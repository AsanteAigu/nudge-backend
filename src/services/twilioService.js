const twilio = require('twilio');

const client = twilio(
  process.env.TWILIO_ACCOUNT_SID,
  process.env.TWILIO_AUTH_TOKEN
);

const FROM = process.env.TWILIO_WHATSAPP_NUMBER; // whatsapp:+14155238886

/**
 * Send a WhatsApp message via Twilio.
 * @param {string} to - E.164 number e.g. +233XXXXXXXXX (we prepend whatsapp:)
 * @param {string} body - Message text
 * @returns {string} Twilio message SID
 */
async function sendWhatsAppMessage(to, body) {
  const message = await client.messages.create({
    from: FROM,
    to: `whatsapp:${to}`,
    body,
  });
  return message.sid;
}

/**
 * Send a 6-digit OTP to a WhatsApp number.
 * @param {string} to - E.164 number e.g. +233XXXXXXXXX
 * @param {string} otp - 6-digit code
 */
async function sendOtp(to, otp) {
  const body = `Your Nudge verification code is: *${otp}*\n\nThis code expires in 10 minutes. Do not share it with anyone.`;
  return sendWhatsAppMessage(to, body);
}

/** Hard ceiling for Twilio WhatsApp messages (their limit is 1,600). */
const MAX_MESSAGE_LENGTH = 1550;

/**
 * Format a ranked email array into the Nudge WhatsApp message format.
 * Stays under Twilio's 1,600-character limit via section-aware truncation:
 *   - URGENT (importance 5): all shown with links
 *   - IMPORTANT (importance 3-4): top emails shown with links, capped to fit budget
 *   - LOW PRIORITY (importance 1-2): count only — no per-email lines
 *
 * @param {Array<RankedEmail>} rankedEmails
 * @param {string} userName
 * @returns {string} Formatted WhatsApp message body ≤ 1,550 chars
 */
function formatReminderMessage(rankedEmails, userName) {
  const now = new Date();
  const timeStr = now.toLocaleString('en-US', {
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const urgent    = rankedEmails.filter(e => e.importance === 5);
  const important = rankedEmails.filter(e => e.importance >= 3 && e.importance <= 4);
  const low       = rankedEmails.filter(e => e.importance <= 2);

  const firstName = userName ? userName.split(' ')[0] : null;
  const footer    = `_Reply *STOP* to pause reminders_`;

  // Build fixed header + footer so we know the character budget for email sections.
  const header = [
    `📬 *Nudge Summary* — ${timeStr}`,
    firstName ? `Hi ${firstName}! Here's what's in your inbox:\n` : '',
  ].join('\n');

  let body = '';

  // ─── URGENT ───────────────────────────────────────────────
  // Always show all urgent emails — these are the most critical.
  if (urgent.length > 0) {
    body += `🔴 *URGENT (${urgent.length} email${urgent.length !== 1 ? 's' : ''})*\n`;
    urgent.forEach(email => {
      const sender  = extractDisplayName(email.sender);
      const summary = truncate(email.summary, 80);
      body += `• *${sender}:* ${summary}\n`;
      body += `  👉 ${email.directLink}\n`;
    });
    body += '\n';
  }

  // ─── IMPORTANT ────────────────────────────────────────────
  // Show as many as fit in the remaining budget; always show at least 1 if any exist.
  if (important.length > 0) {
    const sectionHeader = `🟡 *IMPORTANT (${important.length} email${important.length !== 1 ? 's' : ''})*\n`;
    const lowLine  = low.length > 0
      ? `🟢 *LOW PRIORITY — ${low.length} email${low.length !== 1 ? 's' : ''}* (newsletters, promos)\n\n`
      : '';
    const reserved = header.length + body.length + sectionHeader.length + lowLine.length + footer.length + 10;
    const budget   = MAX_MESSAGE_LENGTH - reserved;

    let importantBlock = '';
    let shown = 0;
    for (const email of important) {
      const sender  = extractDisplayName(email.sender);
      const summary = truncate(email.summary, 80);
      const entry   = `• *${sender}:* ${summary}\n  👉 ${email.directLink}\n`;
      if (importantBlock.length + entry.length > budget && shown > 0) break;
      importantBlock += entry;
      shown++;
    }

    const remaining = important.length - shown;
    if (remaining > 0) {
      importantBlock += `  _…and ${remaining} more important email${remaining !== 1 ? 's' : ''}_\n`;
    }

    body += sectionHeader + importantBlock + '\n';
  }

  // ─── LOW PRIORITY ─────────────────────────────────────────
  // Count only — no per-email detail needed; keeps message short.
  if (low.length > 0) {
    body += `🟢 *LOW PRIORITY — ${low.length} email${low.length !== 1 ? 's' : ''}* (newsletters, promos)\n\n`;
  }

  // ─── No emails ────────────────────────────────────────────
  if (rankedEmails.length === 0) {
    body += '✅ *All clear!* No new unread emails since your last reminder.\n\n';
  }

  const full = `${header}\n${body}${footer}`;

  // Hard ceiling — should never fire with the logic above, but guards edge cases.
  if (full.length <= MAX_MESSAGE_LENGTH) return full;
  return full.slice(0, MAX_MESSAGE_LENGTH - 3) + '...';
}

/**
 * Extract just the display name from a Gmail "From" header.
 * "Prof. Mensah <mensah@univ.edu>" → "Prof. Mensah"
 * "mensah@univ.edu" → "mensah@univ.edu"
 * @param {string} sender
 * @returns {string}
 */
function extractDisplayName(sender) {
  if (!sender) return 'Unknown';
  const match = sender.match(/^(.+?)\s*<.+>$/);
  if (match) return match[1].trim().replace(/^"|"$/g, '');
  return sender.trim();
}

/**
 * Truncate a string to maxLen chars, appending '…' if cut.
 * @param {string} str
 * @param {number} maxLen
 * @returns {string}
 */
function truncate(str, maxLen) {
  if (!str) return '';
  return str.length <= maxLen ? str : str.slice(0, maxLen - 1) + '…';
}

module.exports = { sendOtp, sendWhatsAppMessage, formatReminderMessage };
