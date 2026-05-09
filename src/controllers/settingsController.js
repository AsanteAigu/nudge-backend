const {
  saveSettings,
  toggleActive,
  getSettings,
  getDashboardStats,
} = require('../services/settingsService');
const { fetchUserRow, runReminderPipeline } = require('../services/schedulerService');

async function createSettings(req, res, next) {
  try {
    const { reminder_times, frequency, connected_account_id } = req.body;
    const result = await saveSettings({
      userId: req.user.id,
      reminder_times,
      frequency,
      connected_account_id,
    });
    res.status(201).json({ success: true, settingsId: result.settingsId });
  } catch (err) {
    next(err);
  }
}

async function toggleStatus(req, res, next) {
  try {
    const result = await toggleActive(req.user.id);
    res.json({ success: true, active_status: result.active_status });
  } catch (err) {
    next(err);
  }
}

async function fetchSettings(req, res, next) {
  try {
    const settings = await getSettings(req.user.id);
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
}

async function fetchDashboard(req, res, next) {
  try {
    const stats = await getDashboardStats(req.user.id);
    res.json({ success: true, ...stats });
  } catch (err) {
    next(err);
  }
}

async function triggerNow(req, res, next) {
  try {
    const userRow = await fetchUserRow(req.user.id);
    if (!userRow) {
      return res.status(400).json({ success: false, message: 'No active settings or connected account found. Complete onboarding first.' });
    }
    // Fire and forget — don't await so the HTTP response returns immediately
    runReminderPipeline(userRow).catch(err =>
      console.error('[triggerNow] Pipeline error:', err.message)
    );
    res.json({ success: true, message: 'Test reminder triggered.' });
  } catch (err) {
    next(err);
  }
}

module.exports = { createSettings, toggleStatus, fetchSettings, fetchDashboard, triggerNow };
