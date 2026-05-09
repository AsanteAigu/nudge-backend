const { signupUser, verifyOtp, resendOtp, signinUser } = require('../services/authService');
const { getAuthUrl, handleOAuthCallback } = require('../services/gmailService');

async function signup(req, res, next) {
  try {
    const { name, email, whatsapp_number, timezone } = req.body;
    const result = await signupUser({ name, email, whatsapp_number, timezone });
    res.status(201).json({ success: true, userId: result.userId });
  } catch (err) {
    next(err);
  }
}

async function verifyOtpHandler(req, res, next) {
  try {
    const { userId, otp } = req.body;
    const result = await verifyOtp({ userId, otp });
    res.json({ success: true, token: result.token });
  } catch (err) {
    next(err);
  }
}

async function resendOtpHandler(req, res, next) {
  try {
    const { userId } = req.body;
    await resendOtp({ userId });
    res.json({ success: true, message: 'Verification code resent.' });
  } catch (err) {
    next(err);
  }
}

function initiateGmail(req, res, next) {
  try {
    // ?from=settings lets the callback redirect back to /settings instead of /onboarding
    const returnTo = req.query.from === 'settings' ? 'settings' : 'onboarding';
    const authUrl = getAuthUrl(req.user.id, returnTo);
    res.json({ authUrl });
  } catch (err) {
    next(err);
  }
}

async function gmailCallback(req, res, next) {
  try {
    const { code, state, error } = req.query;

    // Decode returnTo from state before anything else so error redirects go to the right page
    let returnTo = 'onboarding';
    try {
      const jwt = require('jsonwebtoken');
      const decoded = jwt.decode(state);
      if (decoded?.returnTo === 'settings') returnTo = 'settings';
    } catch { /* ignore */ }

    const errorDest = `${process.env.FRONTEND_URL}/${returnTo}`;

    if (error) {
      return res.redirect(`${errorDest}?gmail_error=access_denied`);
    }

    if (!code || !state) {
      return res.redirect(`${errorDest}?gmail_error=missing_params`);
    }

    await handleOAuthCallback(code, state);

    const successParam = returnTo === 'settings' ? 'gmail_reconnected=true' : 'gmail_connected=true';
    res.redirect(`${process.env.FRONTEND_URL}/${returnTo}?${successParam}`);
  } catch (err) {
    console.error('[Gmail Callback Error]', err.message);
    res.redirect(`${process.env.FRONTEND_URL}/onboarding?gmail_error=failed`);
  }
}

async function signinHandler(req, res, next) {
  try {
    const { email } = req.body;
    const result = await signinUser({ email });
    res.json({ success: true, userId: result.userId, whatsapp_number: result.whatsapp_number });
  } catch (err) {
    next(err);
  }
}

module.exports = { signup, verifyOtpHandler, resendOtpHandler, signinHandler, initiateGmail, gmailCallback };
