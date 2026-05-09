const supabase = require('../config/supabase');

/**
 * Save reminder settings for a user.
 * @param {{ userId, reminder_times, frequency, connected_account_id }} params
 * @returns {{ settingsId: string }}
 */
async function saveSettings({ userId, reminder_times, frequency, connected_account_id }) {
  // Upsert — replace if already set for this user
  const { data: existing } = await supabase
    .from('reminder_settings')
    .select('id')
    .eq('user_id', userId)
    .single();

  if (existing) {
    const { error } = await supabase.from('reminder_settings').update({
      reminder_times,
      frequency,
      connected_account_id,
      updated_at: new Date().toISOString(),
    }).eq('id', existing.id);

    if (error) throw Object.assign(new Error('Failed to update settings.'), { status: 500 });
    return { settingsId: existing.id };
  }

  const { data, error } = await supabase.from('reminder_settings').insert({
    user_id: userId,
    connected_account_id,
    active_status: false,
    reminder_times,
    frequency,
  }).select('id').single();

  if (error) throw Object.assign(new Error('Failed to save settings.'), { status: 500 });
  return { settingsId: data.id };
}

/**
 * Toggle active_status for a user's reminder settings.
 * @param {string} userId
 * @returns {{ active_status: boolean }}
 */
async function toggleActive(userId) {
  const { data: settings, error: fetchError } = await supabase
    .from('reminder_settings')
    .select('id, active_status')
    .eq('user_id', userId)
    .single();

  if (fetchError || !settings) {
    throw Object.assign(new Error('No reminder settings found. Please complete onboarding first.'), { status: 404 });
  }

  const newStatus = !settings.active_status;

  const { error: updateError } = await supabase.from('reminder_settings').update({
    active_status: newStatus,
    updated_at: new Date().toISOString(),
  }).eq('id', settings.id);

  if (updateError) throw Object.assign(new Error('Failed to toggle reminder status.'), { status: 500 });

  return { active_status: newStatus };
}

/**
 * Fetch current settings and connected account for a user.
 * @param {string} userId
 * @returns {object}
 */
async function getSettings(userId) {
  const { data: settings, error: settingsError } = await supabase
    .from('reminder_settings')
    .select('*, connected_accounts(gmail_address)')
    .eq('user_id', userId)
    .single();

  if (settingsError || !settings) {
    return null; // Not configured yet — valid state during onboarding
  }

  return {
    id: settings.id,
    active_status: settings.active_status,
    reminder_times: settings.reminder_times,
    frequency: settings.frequency,
    gmail_address: settings.connected_accounts?.gmail_address || null,
    connected_account_id: settings.connected_account_id,
  };
}

/**
 * Fetch dashboard stats + recent logs for a user.
 * @param {string} userId
 * @returns {{ totalEmailsSummarized, totalRemindersSent, urgentEmailsCaught, recentLogs }}
 */
async function getDashboardStats(userId) {
  const { data: logs, error: logsError } = await supabase
    .from('email_logs')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (logsError) throw Object.assign(new Error('Failed to fetch dashboard data.'), { status: 500 });

  const allLogs = logs || [];

  const totalEmailsSummarized = allLogs.reduce((sum, log) => sum + (log.emails_processed_count || 0), 0);
  const totalRemindersSent = allLogs.length;

  // Count emails with importance = 5 across all JSONB email_breakdown arrays
  const urgentEmailsCaught = allLogs.reduce((count, log) => {
    const breakdown = Array.isArray(log.email_breakdown) ? log.email_breakdown : [];
    return count + breakdown.filter(e => e.importance === 5).length;
  }, 0);

  const recentLogs = allLogs.slice(0, 10).map(log => ({
    id: log.id,
    created_at: log.created_at,
    emails_processed_count: log.emails_processed_count,
    delivery_status: log.delivery_status,
    summary_sent: log.summary_sent,
    email_breakdown: log.email_breakdown,
  }));

  return { totalEmailsSummarized, totalRemindersSent, urgentEmailsCaught, recentLogs };
}

/**
 * Set active_status = false for a user identified by whatsapp_number.
 * Used by the Twilio STOP webhook.
 * @param {string} whatsappNumber - E.164 format
 */
async function deactivateByWhatsApp(whatsappNumber) {
  const { data: user } = await supabase
    .from('users')
    .select('id')
    .eq('whatsapp_number', whatsappNumber)
    .single();

  if (!user) return;

  await supabase.from('reminder_settings').update({
    active_status: false,
    updated_at: new Date().toISOString(),
  }).eq('user_id', user.id);
}

module.exports = { saveSettings, toggleActive, getSettings, getDashboardStats, deactivateByWhatsApp };
