const anthropic = require('../config/anthropic');

/**
 * Build the exact email ranking prompt from MASTER_CONTEXT.md.
 * @param {Array<{ messageId, subject, sender, snippet }>} emails
 * @returns {string}
 */
function buildEmailRankingPrompt(emails) {
  return `You are an intelligent email priority assistant for a student.

Here are the user's unread emails:
${JSON.stringify(emails, null, 2)}

Analyze each email and return ONLY a valid JSON array. No markdown. No explanation. Just JSON.

[
  {
    "messageId": "gmail_message_id",
    "subject": "email subject",
    "sender": "sender name or email",
    "senderCategory": "professor|admin|classmate|personal|promotional",
    "importance": <integer 1-5, where 5 is most critical>,
    "reason": "one sentence why this importance score",
    "summary": "one sentence summary of what this email is about",
    "directLink": "https://mail.google.com/mail/u/0/#all/MESSAGE_ID"
  }
]

Importance scoring rules:
- 5 (Critical): Deadlines TODAY, urgent action required, exam/assignment due
- 4 (High): Deadlines this week, professor communications, admin notices
- 3 (Medium): Upcoming events, study group messages, general school info
- 2 (Low): Non-urgent info, newsletters, club announcements
- 1 (Minimal): Promotions, spam, irrelevant mass emails

Return ONLY the JSON array.`;
}

/**
 * Validate that a ranked email object has all required fields.
 * Returns a repaired object if any optional fields are missing.
 * @param {object} item
 * @param {{ messageId, subject, sender }} original - original email for fallback values
 * @returns {object|null} null if item is unrecoverable
 */
function validateRankedEmail(item, original) {
  if (!item || typeof item !== 'object') return null;
  if (!item.messageId) return null;

  return {
    messageId: item.messageId,
    subject: item.subject || original?.subject || '(No Subject)',
    sender: item.sender || original?.sender || 'Unknown',
    senderCategory: item.senderCategory || 'personal',
    importance: Number.isInteger(item.importance) && item.importance >= 1 && item.importance <= 5
      ? item.importance
      : 3,
    reason: item.reason || 'No reason provided.',
    summary: item.summary || 'No summary available.',
    directLink: item.directLink || `https://mail.google.com/mail/u/0/#all/${item.messageId}`,
  };
}

/**
 * Send emails to Claude API for importance ranking.
 * Uses the exact prompt template from MASTER_CONTEXT.md.
 * On JSON parse failure: logs error, returns emails with default importance 3.
 * @param {Array<{ messageId, subject, sender, snippet }>} emails
 * @returns {Array<RankedEmail>}
 */
async function rankEmails(emails) {
  if (!emails || emails.length === 0) return [];

  const prompt = buildEmailRankingPrompt(emails);

  let rawText;
  try {
    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001', // Fast + cheap for high-frequency scheduler use
      max_tokens: 4096, // 17 emails × ~240 tokens each needs headroom; 2048 was truncating
      messages: [{ role: 'user', content: prompt }],
    });

    rawText = message.content[0]?.text || '';
  } catch (apiErr) {
    console.error('[claudeService] Claude API call failed:', apiErr.message);
    // Return fallback: all emails at importance 3
    return emails.map(e => ({
      messageId: e.messageId,
      subject: e.subject,
      sender: e.sender,
      senderCategory: 'personal',
      importance: 3,
      reason: 'Claude API unavailable — defaulting to medium priority.',
      summary: e.snippet || 'No summary available.',
      directLink: `https://mail.google.com/mail/u/0/#all/${e.messageId}`,
    }));
  }

  // Strip markdown code fences if Claude wraps the response
  // Known issue from Phase 1 testing — Claude sometimes returns ```json ... ```
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (parseErr) {
    console.error('[claudeService] JSON parse failed:', parseErr.message);
    console.error('[claudeService] Raw response was:', rawText.slice(0, 500));
    // Fallback: return emails at importance 3
    return emails.map(e => ({
      messageId: e.messageId,
      subject: e.subject,
      sender: e.sender,
      senderCategory: 'personal',
      importance: 3,
      reason: 'Could not parse AI response — defaulting to medium priority.',
      summary: e.snippet || 'No summary available.',
      directLink: `https://mail.google.com/mail/u/0/#all/${e.messageId}`,
    }));
  }

  if (!Array.isArray(parsed)) {
    console.error('[claudeService] Claude returned non-array:', typeof parsed);
    return emails.map(e => ({
      messageId: e.messageId,
      subject: e.subject,
      sender: e.sender,
      senderCategory: 'personal',
      importance: 3,
      reason: 'Unexpected AI response format.',
      summary: e.snippet || '',
      directLink: `https://mail.google.com/mail/u/0/#all/${e.messageId}`,
    }));
  }

  // Build a lookup map for fallback values
  const originalMap = Object.fromEntries(emails.map(e => [e.messageId, e]));

  const validated = parsed
    .map(item => validateRankedEmail(item, originalMap[item?.messageId]))
    .filter(Boolean);

  // Sort by importance descending (5 first)
  return validated.sort((a, b) => b.importance - a.importance);
}

module.exports = { rankEmails };
