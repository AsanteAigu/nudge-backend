/**
 * Scheduler Diagnostic + Manual Cycle Trigger
 * Usage: node src/scripts/debugScheduler.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const supabase = require('../config/supabase');
const { decrypt } = require('../utils/encryption');
const emailService = require('../services/emailService');
const claudeService = require('../services/claudeService');
const { formatReminderMessage, sendWhatsAppMessage } = require('../services/twilioService');

const D = '─'.repeat(56);
const log = (msg) => console.log(`  ${msg}`);
const ok = (msg) => console.log(`  ✅ ${msg}`);
const warn = (msg) => console.log(`  ⚠️  ${msg}`);
const fail = (msg) => console.log(`  ❌ ${msg}`);
const head = (msg) => { console.log(`\n${D}\n  ${msg}\n${D}`); };

// ─── isTimeToRemind — inline copy with verbose output ────────────────────────
function isTimeToRemindVerbose(reminderTimes, userTimezone) {
  const nowUtc = new Date();

  const localTimeStr = nowUtc.toLocaleTimeString('en-US', {
    timeZone: userTimezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const [localHour, localMinute] = localTimeStr.split(':').map(Number);
  const localMinutesSinceMidnight = localHour * 60 + localMinute;

  log(`UTC now:        ${nowUtc.toISOString()}`);
  log(`Local time (${userTimezone}): ${localTimeStr}  →  ${localMinutesSinceMidnight} min since midnight`);
  log(`Reminder times: [${reminderTimes.join(', ')}]`);

  let matched = false;
  for (const t of reminderTimes) {
    const [h, m] = t.split(':').map(Number);
    const targetMinutes = h * 60 + m;
    const diff = Math.abs(localMinutesSinceMidnight - targetMinutes);
    const hit = diff === 0;
    log(`  → "${t}" = ${targetMinutes} min  |  diff = ${diff} min  |  exact match? ${hit ? '✅ YES' : '❌ no'}`);
    if (hit) matched = true;
  }

  return matched;
}

async function main() {
  console.log('\n' + '═'.repeat(56));
  console.log('  Nudge — Scheduler Diagnostic');
  console.log('═'.repeat(56));

  // ── 1. Raw reminder_settings table ───────────────────────────────────────
  head('STEP 1 — reminder_settings table (raw)');

  const { data: allSettings, error: settingsErr } = await supabase
    .from('reminder_settings')
    .select('id, user_id, active_status, reminder_times, frequency, connected_account_id, created_at, updated_at');

  if (settingsErr) {
    fail(`Query failed: ${settingsErr.message}`);
    process.exit(1);
  }

  if (!allSettings?.length) {
    warn('No rows in reminder_settings at all.');
    log('The user has not completed the onboarding schedule step yet.');
    log('Complete onboarding → set schedule → Activate Nudge → then re-run this script.');
    process.exit(0);
  }

  log(`Total rows in reminder_settings: ${allSettings.length}`);
  allSettings.forEach((row, i) => {
    log('');
    log(`Row ${i + 1}:`);
    log(`  id:                   ${row.id}`);
    log(`  user_id:              ${row.user_id}`);
    log(`  active_status:        ${row.active_status}  ← must be TRUE for scheduler to fire`);
    log(`  reminder_times (raw): ${JSON.stringify(row.reminder_times)}`);
    log(`  reminder_times type:  ${typeof row.reminder_times} / isArray=${Array.isArray(row.reminder_times)}`);
    if (Array.isArray(row.reminder_times)) {
      row.reminder_times.forEach((t, ti) => {
        log(`    [${ti}] value="${t}"  type=${typeof t}  length=${String(t).length}`);
      });
    }
    log(`  frequency:            ${row.frequency}`);
    log(`  connected_account_id: ${row.connected_account_id}`);
    log(`  created_at:           ${row.created_at}`);
    log(`  updated_at:           ${row.updated_at}`);
  });

  const activeSettings = allSettings.filter(r => r.active_status === true);
  log('');
  if (activeSettings.length === 0) {
    warn(`active_status is FALSE on all rows — scheduler will find 0 active users.`);
    log('Fix: hit the power button on the dashboard, or run this SQL in Supabase:');
    log(`  UPDATE reminder_settings SET active_status = true WHERE user_id = '${allSettings[0].user_id}';`);

    // Force-activate for this test run
    log('');
    log('Forcing active_status = true for this test run only...');
    await supabase.from('reminder_settings')
      .update({ active_status: true })
      .eq('id', allSettings[0].id);
    log('Done — re-querying with forced activation...');
  } else {
    ok(`${activeSettings.length} row(s) have active_status = true`);
  }

  // ── 2. fetchActiveUsers — the scheduler's actual query ───────────────────
  head('STEP 2 — fetchActiveUsers() result (scheduler join query)');

  const { data: joined, error: joinErr } = await supabase
    .from('reminder_settings')
    .select(`
      id, user_id, reminder_times, frequency,
      users ( id, name, whatsapp_number, timezone ),
      connected_accounts ( id, gmail_address, token_expiry, encrypted_access_token, encrypted_refresh_token )
    `)
    .eq('active_status', true);

  if (joinErr) { fail(`Join query error: ${joinErr.message}`); process.exit(1); }

  const validRows = (joined || []).filter(r => r.users && r.connected_accounts);

  log(`Rows returned from join: ${(joined || []).length}`);
  log(`Rows with valid user + account: ${validRows.length}`);

  if (validRows.length === 0) {
    warn('No valid rows after join. Likely causes:');
    log('  • users row missing for this user_id');
    log('  • connected_accounts row missing (Gmail not connected)');
    log('  • connected_accounts is an array — checking structure...');

    if (joined?.length) {
      joined.forEach((r, i) => {
        log(`  Row ${i + 1}: users=${JSON.stringify(r.users)}, connected_accounts=${JSON.stringify(r.connected_accounts)}`);
      });
    }
    process.exit(1);
  }

  // ── 3. isTimeToRemind check for each user ────────────────────────────────
  head('STEP 3 — isTimeToRemind() for each active user');

  let pipelineTargets = [];

  for (const row of validRows) {
    const user = row.users;
    const account = Array.isArray(row.connected_accounts)
      ? row.connected_accounts[0]
      : row.connected_accounts;

    log('');
    log(`User: ${user.name} (${user.whatsapp_number})`);
    log(`Gmail: ${account?.gmail_address}`);
    log(`Token expiry: ${account?.token_expiry}`);
    log('');

    const shouldRun = isTimeToRemindVerbose(row.reminder_times || [], user.timezone || 'UTC');

    log('');
    if (shouldRun) {
      ok('isTimeToRemind() → TRUE — pipeline WILL run');
      pipelineTargets.push({ row, user, account });
    } else {
      warn('isTimeToRemind() → FALSE — not their reminder time right now');
      log('Forcing pipeline run anyway for this diagnostic...');
      pipelineTargets.push({ row, user, account, forced: true });
    }
  }

  // ── 4. Run pipeline for each target ──────────────────────────────────────
  for (const { row, user, account, forced } of pipelineTargets) {
    head(`STEP 4 — Running pipeline for ${user.name}${forced ? ' (FORCED — time mismatch)' : ''}`);

    // Token check
    log('Checking token expiry...');
    const tokenExpiry = new Date(account.token_expiry);
    const isExpired = new Date() >= tokenExpiry;
    log(`Token expires: ${account.token_expiry}  |  expired? ${isExpired}`);

    let plainAccessToken;
    try {
      if (isExpired) {
        warn('Token expired — refreshing');
        plainAccessToken = await emailService.refreshAccessToken(account.id);
        ok('Token refreshed');
      } else {
        plainAccessToken = decrypt(account.encrypted_access_token);
        ok('Token decrypted from DB');
      }
    } catch (e) {
      fail(`Token step failed: ${e.message}`);
      continue;
    }

    // Fetch emails
    log('');
    log('Fetching unread emails (last 24h)...');
    let emails = [];
    try {
      emails = await emailService.fetchUnreadEmails(plainAccessToken, null);
      ok(`Fetched ${emails.length} unread email(s)`);
      if (emails.length === 0) {
        warn('No unread emails — pipeline will log "skipped" and stop here');
        await supabase.from('email_logs').insert({
          user_id: user.id,
          connected_account_id: account.id,
          summary_sent: 'No new unread emails since last reminder.',
          email_breakdown: [],
          delivery_status: 'skipped',
          emails_processed_count: 0,
        });
        continue;
      }
      emails.forEach((e, i) => {
        log(`  ${i + 1}. [${e.importance ?? '?'}/5] ${e.subject}  — ${e.sender}`);
      });
    } catch (e) {
      fail(`Gmail fetch failed: ${e.message}`);
      continue;
    }

    // Claude ranking
    log('');
    log(`Sending ${emails.length} email(s) to Claude for ranking...`);
    let ranked = [];
    try {
      ranked = await claudeService.rankEmails(emails);
      ok(`Claude returned ${ranked.length} ranked email(s)`);
      ranked.forEach((e, i) => {
        log(`  ${i + 1}. [${e.importance}/5] ${e.subject}`);
        log(`       Reason: ${e.reason}`);
      });
    } catch (e) {
      fail(`Claude ranking failed: ${e.message}`);
      continue;
    }

    // Format message
    log('');
    log('Formatting WhatsApp message...');
    const message = formatReminderMessage(ranked, user.name);
    ok(`Message formatted (${message.length} chars)`);
    log('--- MESSAGE PREVIEW ---');
    message.split('\n').forEach(line => log(`  ${line}`));
    log('--- END PREVIEW ---');

    // Send WhatsApp
    log('');
    log(`Sending WhatsApp to ${user.whatsapp_number}...`);
    try {
      const sid = await sendWhatsAppMessage(user.whatsapp_number, message);
      ok(`WhatsApp sent! SID: ${sid}`);
    } catch (e) {
      fail(`Twilio send failed: ${e.message}`);
      continue;
    }

    // Save log
    log('');
    log('Saving to email_logs...');
    const { error: logErr } = await supabase.from('email_logs').insert({
      user_id: user.id,
      connected_account_id: account.id,
      summary_sent: message,
      email_breakdown: ranked,
      delivery_status: 'delivered',
      emails_processed_count: emails.length,
    });
    if (logErr) warn(`Log save failed: ${logErr.message}`);
    else ok('Saved to email_logs — dashboard will update');
  }

  console.log('\n' + '═'.repeat(56));
  console.log('  Diagnostic complete.');
  console.log('═'.repeat(56) + '\n');
}

main().catch(err => {
  console.error('\n[FATAL]', err.message, '\n', err.stack);
  process.exit(1);
});
