const { deactivateByWhatsApp } = require('../services/settingsService');

/**
 * Twilio WhatsApp webhook — handles inbound messages.
 * If a user replies "STOP", their reminders are deactivated.
 * Always returns 200 — Twilio requires this.
 */
async function twilioWebhook(req, res) {
  try {
    const body = (req.body.Body || '').trim().toUpperCase();
    const from = (req.body.From || '').replace('whatsapp:', ''); // strip prefix → E.164

    if (body === 'STOP' && from) {
      await deactivateByWhatsApp(from);
      console.log(`[Twilio Webhook] STOP received from ${from} — reminders deactivated`);
    }
  } catch (err) {
    console.error('[Twilio Webhook Error]', err.message);
  }

  // Always 200 — Twilio retries if it gets anything else
  res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
}

module.exports = { twilioWebhook };
