/**
 * Manual Scheduler Trigger — Phase 3 End-to-End Test
 * Runs one full reminder pipeline cycle with verbose output.
 * Usage: node src/scripts/manualTrigger.js
 *
 * This bypasses the time-match check (isTimeToRemind) and
 * forces the pipeline to run for the first user found with:
 *   - a connected Gmail account
 *   - reminder_settings row (active or not)
 */
require('dotenv').config();

const supabase = require('../config/supabase');
const { decrypt } = require('../utils/encryption');
const emailService = require('../services/emailService');
const claudeService = require('../services/claudeService');
const { formatReminderMessage, sendWhatsAppMessage } = require('../services/twilioService');

const DIVIDER = '─'.repeat(52);

function log(step, msg, data) {
  console.log(`\n${DIVIDER}`);
  console.log(`  STEP ${step}: ${msg}`);
  console.log(DIVIDER);
  if (data !== undefined) console.log(data);
}

function ok(msg)   { console.log(`  ✅ ${msg}`); }
function warn(msg) { console.log(`  ⚠️  ${msg}`); }
function fail(msg) { console.log(`  ❌ ${msg}`); }

async function run() {
  console.log('\n' + '═'.repeat(52));
  console.log('  Nudge — Manual End-to-End Pipeline Trigger');
  console.log('═'.repeat(52));

  // ─── STEP 1: Find a testable user ──────────────────────────
  log(1, 'Looking for a user with connected Gmail');

  const { data: accounts, error: accErr } = await supabase
    .from('connected_accounts')
    .select(`
      id,
      user_id,
      gmail_address,
      encrypted_access_token,
      encrypted_refresh_token,
      token_expiry,
      users ( id, name, email, whatsapp_number, timezone ),
      reminder_settings ( id, active_status, reminder_times, frequency )
    `)
    .limit(5);

  if (accErr || !accounts?.length) {
    fail('No connected Gmail accounts found in the database.');
    console.log('\n  You need to complete signup → verify → connect Gmail first.');
    console.log('  Run the frontend: npm run dev (in nudge-frontend)');
    process.exit(1);
  }

  // Pick the first account that has a linked user
  const account = accounts.find(a => a.users && a.users.whatsapp_number);
  if (!account) {
    fail('Found connected accounts but no linked users with WhatsApp numbers.');
    process.exit(1);
  }

  const user = account.users;
  const settings = account.reminder_settings?.[0];

  ok(`Found user: ${user.name} (${user.email})`);
  ok(`Gmail:      ${account.gmail_address}`);
  ok(`WhatsApp:   ${user.whatsapp_number}`);
  ok(`Timezone:   ${user.timezone}`);
  ok(`Settings:   ${settings ? `active=${settings.active_status}, times=${settings.reminder_times?.join(', ')}` : 'No settings row — will still test pipeline'}`);

  // ─── STEP 2: Token check + refresh if needed ───────────────
  log(2, 'Checking Gmail token expiry');

  const tokenExpiry = new Date(account.token_expiry);
  const isExpired = new Date() >= tokenExpiry;
  const expiresIn = Math.round((tokenExpiry - new Date()) / 60000);

  let plainAccessToken;

  if (isExpired) {
    warn(`Token expired (was: ${account.token_expiry}) — refreshing`);
    try {
      plainAccessToken = await emailService.refreshAccessToken(account.id);
      ok('Token refreshed and re-encrypted in DB');
    } catch (e) {
      fail(`Token refresh failed: ${e.message}`);
      console.log('\n  This usually means the refresh_token is invalid.');
      console.log('  Re-connect Gmail via the onboarding flow to fix it.');
      process.exit(1);
    }
  } else {
    ok(`Token valid — expires in ${expiresIn} minutes`);
    plainAccessToken = decrypt(account.encrypted_access_token);
  }

  // ─── STEP 3: Fetch unread emails ───────────────────────────
  log(3, 'Fetching unread emails from Gmail API');

  let emails;
  try {
    // Use null for lastReminderTime → fetch last 24h of unread emails
    emails = await emailService.fetchUnreadEmails(plainAccessToken, null);
  } catch (e) {
    fail(`Gmail fetch failed: ${e.message}`);
    process.exit(1);
  }

  if (emails.length === 0) {
    warn('No unread emails in the last 24 hours.');
    console.log('\n  Pipeline stops here — no email to rank or send.');
    console.log('  Send yourself an email and try again, or check Gmail directly.');
    process.exit(0);
  }

  ok(`Fetched ${emails.length} unread email(s):`);
  emails.forEach((e, i) => {
    console.log(`  ${i + 1}. [${e.messageId}]`);
    console.log(`     From:    ${e.sender}`);
    console.log(`     Subject: ${e.subject}`);
    console.log(`     Snippet: ${e.snippet?.slice(0, 80)}${e.snippet?.length > 80 ? '…' : ''}`);
  });

  // ─── STEP 4: Claude ranking ─────────────────────────────────
  log(4, `Sending ${emails.length} email(s) to Claude for ranking`);

  let ranked;
  try {
    ranked = await claudeService.rankEmails(emails);
  } catch (e) {
    fail(`Claude ranking failed: ${e.message}`);
    process.exit(1);
  }

  ok(`Claude returned ${ranked.length} ranked email(s):`);
  ranked.forEach((e, i) => {
    const importanceLabel = ['', 'Minimal', 'Low', 'Medium', 'High', 'URGENT'][e.importance] || '?';
    console.log(`  ${i + 1}. [${e.importance}/5 — ${importanceLabel}] ${e.subject}`);
    console.log(`     From:   ${e.sender}`);
    console.log(`     Reason: ${e.reason}`);
    console.log(`     Link:   ${e.directLink}`);
  });

  // ─── STEP 5: Format WhatsApp message ───────────────────────
  log(5, 'Formatting WhatsApp message');

  const message = formatReminderMessage(ranked, user.name);

  console.log('\n  Message preview (exactly what WhatsApp will receive):');
  console.log('  ┌' + '─'.repeat(50) + '┐');
  message.split('\n').forEach(line => {
    console.log(`  │ ${line.padEnd(49)}│`);
  });
  console.log('  └' + '─'.repeat(50) + '┘');
  console.log(`\n  Total length: ${message.length} characters`);

  // ─── STEP 6: Send WhatsApp message ─────────────────────────
  log(6, `Sending WhatsApp to ${user.whatsapp_number}`);

  let sid;
  try {
    sid = await sendWhatsAppMessage(user.whatsapp_number, message);
    ok(`WhatsApp sent! Twilio SID: ${sid}`);
  } catch (e) {
    fail(`Twilio send failed: ${e.message}`);
    console.log('\n  Common causes:');
    console.log('  • Number not joined to Twilio sandbox');
    console.log('    → WhatsApp → +14155238886 → "join <your-word>"');
    console.log('  • TWILIO_ACCOUNT_SID or AUTH_TOKEN wrong in .env');
    console.log('  • TWILIO_WHATSAPP_NUMBER wrong format (needs "whatsapp:+...")');
    process.exit(1);
  }

  // ─── STEP 7: Save to email_logs ────────────────────────────
  log(7, 'Saving to email_logs table');

  const connectedAccountId = account.id;
  const { error: logErr } = await supabase.from('email_logs').insert({
    user_id: user.id,
    connected_account_id: connectedAccountId,
    summary_sent: message,
    email_breakdown: ranked,
    delivery_status: 'delivered',
    emails_processed_count: emails.length,
  });

  if (logErr) {
    warn(`Log save failed: ${logErr.message} (pipeline still succeeded)`);
  } else {
    ok('Log saved to email_logs table');
    ok('Dashboard stats will update on next refresh');
  }

  // ─── RESULT ─────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(52));
  console.log('  END-TO-END RESULT');
  console.log('═'.repeat(52));
  console.log(`  ✅ Gmail fetch:    ${emails.length} emails`);
  console.log(`  ✅ Claude ranking: ${ranked.length} ranked`);
  console.log(`  ✅ WhatsApp sent:  SID ${sid}`);
  console.log(`  ✅ Log saved:      email_logs table`);
  console.log(`\n  Check your WhatsApp at ${user.whatsapp_number}`);
  console.log('═'.repeat(52) + '\n');
}

run().catch(err => {
  console.error('\n[FATAL]', err.message);
  console.error(err.stack);
  process.exit(1);
});
