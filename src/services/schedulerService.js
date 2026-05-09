const supabase = require('../config/supabase');
const { decrypt } = require('../utils/encryption');
const emailService = require('./emailService');
const claudeService = require('./claudeService');
const { sendWhatsAppMessage, formatReminderMessage } = require('./twilioService');

/**
 * Query all users with active reminders.
 * Joins reminder_settings → users → connected_accounts.
 * @returns {Array<ActiveUser>}
 */
async function fetchActiveUsers() {
  const { data, error } = await supabase
    .from('reminder_settings')
    .select(`
      id,
      user_id,
      connected_account_id,
      reminder_times,
      frequency,
      users (
        name,
        whatsapp_number,
        timezone
      ),
      connected_accounts (
        id,
        encrypted_access_token,
        encrypted_refresh_token,
        token_expiry,
        gmail_address
      )
    `)
    .eq('active_status', true);

  if (error) {
    console.error('[schedulerService] Failed to fetch active users:', error.message);
    return [];
  }

  return (data || []).filter(row => row.users && row.connected_accounts);
}

/**
 * Check if the current moment is within the 1-minute fire window for any of
 * a user's reminder times.
 *
 * The cron runs every minute. We allow diff >= 0 && diff <= 1, meaning:
 *   - diff 0 → cron fired at exactly the reminder minute (ideal)
 *   - diff 1 → cron fired one minute late (e.g. server hiccup on the exact minute)
 *
 * Double-fire protection comes from the dedup check in the scheduler loop,
 * not here — so this window is safe to be inclusive of 1.
 *
 * @param {string[]} reminderTimes - Array of "HH:MM" strings in user's timezone
 * @param {string} userTimezone - IANA timezone string e.g. "Africa/Accra"
 * @returns {boolean}
 */
function isTimeToRemind(reminderTimes, userTimezone) {
  if (!reminderTimes || reminderTimes.length === 0) return false;

  const nowUtc = new Date();

  // Get current time in user's timezone
  const localTimeStr = nowUtc.toLocaleTimeString('en-US', {
    timeZone: userTimezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  // localTimeStr may be "08:30" or "08:03" — parse to minutes since midnight
  const [localHour, localMinute] = localTimeStr.split(':').map(Number);
  const localMinutesSinceMidnight = localHour * 60 + localMinute;

  return reminderTimes.some(t => {
    const [h, m] = t.split(':').map(Number);
    const targetMinutes = h * 60 + m;
    const diff = localMinutesSinceMidnight - targetMinutes;
    // Fire if we are 0 or 1 minute past the scheduled time
    return diff >= 0 && diff <= 1;
  });
}

/**
 * Deduplication guard: returns true if this user already received a reminder
 * in the last 30 minutes (delivered or skipped). Prevents double-firing when
 * the server recovers from a hiccup or when the 1-minute window straddles two
 * cron ticks for the same reminder time.
 *
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
async function recentlySent(userId) {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('email_logs')
    .select('id')
    .eq('user_id', userId)
    .gte('created_at', cutoff)
    .limit(1);

  if (error) {
    console.error(`[schedulerService] recentlySent check failed for ${userId}:`, error.message);
    return false; // Fail open — don't block on a DB error
  }

  return (data && data.length > 0);
}

/**
 * Run the full reminder pipeline for a single user.
 * ENTIRE FUNCTION is wrapped in try/catch — one user failure never crashes the scheduler.
 * @param {object} userRow - Row from fetchActiveUsers()
 */
async function runReminderPipeline(userRow) {
  const userId = userRow.user_id;
  const settingsId = userRow.id;
  const account = userRow.connected_accounts;
  const user = userRow.users;

  try {
    console.log(`[scheduler] Starting pipeline for user ${userId} (${user.whatsapp_number})`);

    // ─── Step 1: Check token expiry ────────────────────────────────────────
    const tokenExpiry = new Date(account.token_expiry);
    const isExpired = new Date() >= tokenExpiry;

    let plainAccessToken;
    const connectedAccountId = account.id;

    if (isExpired) {
      console.log(`[scheduler] Token expired for ${userId} — refreshing`);
      // refreshAccessToken updates the DB and returns the new plaintext token
      plainAccessToken = await emailService.refreshAccessToken(connectedAccountId);
    } else {
      plainAccessToken = decrypt(account.encrypted_access_token);
    }

    // ─── Step 2: Fetch unread emails since last reminder ───────────────────
    // Find the last reminder sent to this user
    const { data: lastLog } = await supabase
      .from('email_logs')
      .select('created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    const lastReminderTime = lastLog?.created_at || null;
    const emails = await emailService.fetchUnreadEmails(plainAccessToken, lastReminderTime);

    // ─── Step 3: Handle no unread emails ──────────────────────────────────
    if (emails.length === 0) {
      console.log(`[scheduler] No unread emails for ${userId} — skipping reminder`);
      // Log a "no emails" entry so the dashboard shows activity
      await supabase.from('email_logs').insert({
        user_id: userId,
        connected_account_id: connectedAccountId,
        summary_sent: 'No new unread emails since last reminder.',
        email_breakdown: [],
        delivery_status: 'skipped',
        emails_processed_count: 0,
      });
      return;
    }

    console.log(`[scheduler] ${emails.length} unread emails for ${userId} — ranking with Claude`);

    // ─── Step 4: Rank emails with Claude ──────────────────────────────────
    const rankedEmails = await claudeService.rankEmails(emails);

    // ─── Step 5: Format WhatsApp message ──────────────────────────────────
    const message = formatReminderMessage(rankedEmails, user.name);

    // ─── Step 6: Send WhatsApp reminder ───────────────────────────────────
    const sid = await sendWhatsAppMessage(user.whatsapp_number, message);
    console.log(`[scheduler] WhatsApp sent to ${user.whatsapp_number} — SID: ${sid}`);

    // ─── Step 7: Save log to email_logs ───────────────────────────────────
    await supabase.from('email_logs').insert({
      user_id: userId,
      connected_account_id: connectedAccountId,
      summary_sent: message,
      email_breakdown: rankedEmails,
      delivery_status: 'delivered',
      emails_processed_count: emails.length,
    });

    console.log(`[scheduler] Pipeline complete for ${userId}`);

  } catch (err) {
    // Per-user catch — this user's failure is logged but does NOT propagate
    console.error(`[scheduler] Pipeline FAILED for user ${userId}:`, err.message);

    // Attempt to log the failure to email_logs for visibility
    try {
      await supabase.from('email_logs').insert({
        user_id: userId,
        connected_account_id: userRow.connected_accounts?.id,
        summary_sent: `Reminder failed: ${err.message}`,
        email_breakdown: [],
        delivery_status: 'failed',
        emails_processed_count: 0,
      });
    } catch (logErr) {
      console.error(`[scheduler] Could not log failure for ${userId}:`, logErr.message);
    }
  }
}

/**
 * Fetch a single user's scheduler row by userId.
 * Used by the trigger-now endpoint to run the pipeline on demand.
 * @param {string} userId
 * @returns {object|null}
 */
async function fetchUserRow(userId) {
  const { data, error } = await supabase
    .from('reminder_settings')
    .select(`
      id,
      user_id,
      connected_account_id,
      reminder_times,
      frequency,
      users (
        name,
        whatsapp_number,
        timezone
      ),
      connected_accounts (
        id,
        encrypted_access_token,
        encrypted_refresh_token,
        token_expiry,
        gmail_address
      )
    `)
    .eq('user_id', userId)
    .single();

  if (error || !data) return null;
  if (!data.users || !data.connected_accounts) return null;
  return data;
}

module.exports = { fetchActiveUsers, isTimeToRemind, recentlySent, runReminderPipeline, fetchUserRow };
