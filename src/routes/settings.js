const express = require('express');
const { body } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { remindLimiter } = require('../middleware/rateLimiter');
const {
  createSettings,
  toggleStatus,
  fetchSettings,
  fetchDashboard,
  triggerNow,
} = require('../controllers/settingsController');

const router = express.Router();

// All settings routes require auth
router.use(requireAuth);

// POST /api/settings — save reminder schedule after onboarding
router.post(
  '/',
  [
    body('reminder_times')
      .isArray({ min: 1, max: 3 })
      .withMessage('reminder_times must be an array of 1 to 3 times.'),
    body('reminder_times.*')
      .matches(/^([01]\d|2[0-3]):[0-5]\d$/)
      .withMessage('Each reminder time must be in HH:MM format (e.g. 08:00).'),
    body('frequency')
      .isIn(['daily', 'twice_daily', 'custom'])
      .withMessage('frequency must be daily, twice_daily, or custom.'),
    body('connected_account_id').isUUID().withMessage('Invalid connected account ID.'),
  ],
  validate,
  createSettings
);

// PATCH /api/settings/toggle — power button
router.patch('/toggle', remindLimiter, toggleStatus);

// POST /api/settings/trigger-now — send a test reminder immediately
router.post('/trigger-now', remindLimiter, triggerNow);

// GET /api/settings — fetch current settings
router.get('/', fetchSettings);

// GET /api/dashboard — stats + recent logs
router.get('/dashboard', fetchDashboard);

module.exports = router;
