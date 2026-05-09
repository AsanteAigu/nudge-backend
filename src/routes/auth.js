const express = require('express');
const { body } = require('express-validator');
const { authLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const {
  signup,
  verifyOtpHandler,
  resendOtpHandler,
  signinHandler,
  initiateGmail,
  gmailCallback,
} = require('../controllers/authController');

const router = express.Router();

// POST /api/auth/signup
router.post(
  '/signup',
  authLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required.'),
    body('email').isEmail().normalizeEmail().withMessage('A valid email address is required.'),
    body('whatsapp_number')
      .matches(/^\+[1-9]\d{7,14}$/)
      .withMessage('WhatsApp number must be in E.164 format (e.g. +233XXXXXXXXX).'),
    body('timezone').trim().notEmpty().withMessage('Timezone is required.'),
  ],
  validate,
  signup
);

// POST /api/auth/verify-otp
router.post(
  '/verify-otp',
  authLimiter,
  [
    body('userId').isUUID().withMessage('Invalid user ID.'),
    body('otp')
      .isLength({ min: 6, max: 6 })
      .isNumeric()
      .withMessage('OTP must be a 6-digit number.'),
  ],
  validate,
  verifyOtpHandler
);

// POST /api/auth/resend-otp
router.post(
  '/resend-otp',
  authLimiter,
  [body('userId').isUUID().withMessage('Invalid user ID.')],
  validate,
  resendOtpHandler
);

// POST /api/auth/signin — send OTP to existing user's WhatsApp for sign-in
router.post(
  '/signin',
  authLimiter,
  [body('email').isEmail().normalizeEmail().withMessage('A valid email address is required.')],
  validate,
  signinHandler
);

// GET /api/auth/gmail — requires JWT auth to embed userId in OAuth state
router.get('/gmail', requireAuth, initiateGmail);

// GET /api/auth/gmail/callback — Google redirects here
router.get('/gmail/callback', gmailCallback);

// GET /api/auth/connected-account — fetch the user's connected Gmail account
// Queries connected_accounts directly (safe during onboarding before reminder_settings exists)
router.get('/connected-account', requireAuth, async (req, res, next) => {
  try {
    const supabase = require('../config/supabase');
    const { data, error } = await supabase
      .from('connected_accounts')
      .select('id, gmail_address')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (error || !data) {
      return res.json({ success: true, account: null });
    }
    res.json({ success: true, account: { id: data.id, gmail_address: data.gmail_address } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
