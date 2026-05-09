const cron = require('node-cron');
const { fetchActiveUsers, isTimeToRemind, runReminderPipeline } = require('../services/schedulerService');

/**
 * Start the Nudge background scheduler.
 * Ticks every minute (CRON_SCHEDULE=* * * * *).
 * For each active user:
 *   1. isTimeToRemind    — checks if current minute is within 0–1 min of a reminder time
 *   2. runReminderPipeline — executes the full email → Claude → WhatsApp flow
 * Per-user try/catch inside runReminderPipeline — one failure never crashes the cron.
 */
function startScheduler() {
  const schedule = process.env.CRON_SCHEDULE || '* * * * *'; // Every minute

  cron.schedule(schedule, async () => {
    console.log('[Scheduler tick]', new Date().toISOString());

    let activeUsers;
    try {
      activeUsers = await fetchActiveUsers();
    } catch (err) {
      console.error('[cron] Failed to fetch active users:', err.message);
      return;
    }

    console.log('[Active users found]', activeUsers.length);

    if (activeUsers.length === 0) {
      console.log('[cron] No active users — nothing to do');
      return;
    }

    for (const userRow of activeUsers) {
      try {
        const { reminder_times } = userRow;
        const timezone = userRow.users?.timezone || 'UTC';

        console.log('[User]', userRow.user_id, 'reminder_times:', reminder_times, 'timezone:', timezone);
        const match = isTimeToRemind(reminder_times, timezone);
        console.log('[isTimeToRemind result]', match);

        if (!match) {
          console.log('[cron] No time match for user', userRow.user_id, '— skipping');
          continue;
        }

        console.log(`[cron] Time match for user ${userRow.user_id} — launching pipeline`);
        // runReminderPipeline has its own internal try/catch
        await runReminderPipeline(userRow);

      } catch (err) {
        // Extra safety net — runReminderPipeline should never throw, but just in case
        console.error(`[cron] Unexpected error for user ${userRow.user_id}:`, err.message);
      }
    }

    console.log('[cron] Tick complete');
  });

  console.log(`[Nudge] Scheduler started — running on schedule: ${schedule}`);
}

module.exports = { startScheduler };
