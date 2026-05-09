const express = require('express');
const { twilioWebhook } = require('../controllers/webhookController');

const router = express.Router();

// POST /api/webhooks/twilio — Twilio sends inbound WhatsApp messages here
// No auth — Twilio calls this directly
// express.urlencoded handles Twilio's application/x-www-form-urlencoded body
router.post('/twilio', twilioWebhook);

module.exports = router;
