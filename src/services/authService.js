const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const supabase = require('../config/supabase');
const { sendOtp } = require('./twilioService');

/**
 * Generate a cryptographically random 6-digit OTP.
 */
function generateOtp() {
  return String(crypto.randomInt(100000, 999999));
}

/**
 * Issue a signed JWT for a verified user.
 * @param {{ userId: string, email: string }} payload
 */
function issueToken({ userId, email }) {
  return jwt.sign({ userId, email }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

/**
 * Create a new user in Supabase Auth + users table, then send WhatsApp OTP.
 * @param {{ name, email, whatsapp_number, timezone }} userData
 * @returns {{ userId: string }}
 */
async function signupUser({ name, email, whatsapp_number, timezone }) {
  // Create Supabase auth user. We use a random password — user never signs in with it.
  // Auth into protected routes is via our JWT_SECRET after WhatsApp OTP verification.
  const tempPassword = crypto.randomBytes(32).toString('hex');

  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
  });

  if (authError) {
    const msg = authError.message.toLowerCase();
    if (msg.includes('already registered') || msg.includes('already exists')) {
      throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
    }
    throw Object.assign(new Error(authError.message), { status: 400 });
  }

  const userId = authData.user.id;

  // Save profile to users table
  const { error: insertError } = await supabase.from('users').insert({
    id: userId,
    name,
    email,
    whatsapp_number,
    timezone,
    is_whatsapp_verified: false,
  });

  if (insertError) {
    await supabase.auth.admin.deleteUser(userId).catch(() => {});
    throw Object.assign(new Error('Failed to save user profile.'), { status: 500 });
  }

  // Generate and store OTP
  const otp = generateOtp();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  const { error: otpError } = await supabase.from('otp_codes').insert({
    user_id: userId,
    whatsapp_number,
    otp_code: otp,
    expires_at: expiresAt,
    used: false,
    attempts: 0,
  });

  if (otpError) {
    throw Object.assign(new Error('Failed to store verification code.'), { status: 500 });
  }

  // Send OTP via Twilio WhatsApp
  await sendOtp(whatsapp_number, otp);

  return { userId };
}

/**
 * Verify a 6-digit OTP for a user.
 * On success: flips is_whatsapp_verified = true, returns a signed JWT.
 * @param {{ userId: string, otp: string }} params
 * @returns {{ token: string }}
 */
async function verifyOtp({ userId, otp }) {
  // Fetch the latest unused OTP for this user
  const { data: otpRow, error: fetchError } = await supabase
    .from('otp_codes')
    .select('*')
    .eq('user_id', userId)
    .eq('used', false)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (fetchError || !otpRow) {
    throw Object.assign(new Error('No pending verification found. Please request a new code.'), { status: 404 });
  }

  // Check expiry
  if (new Date() > new Date(otpRow.expires_at)) {
    throw Object.assign(new Error('Verification code has expired. Please request a new one.'), { status: 410 });
  }

  // Check code
  if (otpRow.otp_code !== String(otp)) {
    await supabase.from('otp_codes').update({ attempts: (otpRow.attempts || 0) + 1 }).eq('id', otpRow.id);
    throw Object.assign(new Error('Incorrect verification code. Please try again.'), { status: 400 });
  }

  // Mark OTP as used
  await supabase.from('otp_codes').update({ used: true }).eq('id', otpRow.id);

  // Flip is_whatsapp_verified
  await supabase.from('users').update({ is_whatsapp_verified: true, updated_at: new Date().toISOString() }).eq('id', userId);

  // Fetch user email for token payload
  const { data: user } = await supabase.from('users').select('email').eq('id', userId).single();

  const token = issueToken({ userId, email: user.email });
  return { token };
}

/**
 * Resend an OTP to a user (invalidates previous codes first).
 * @param {{ userId: string }} params
 */
async function resendOtp({ userId }) {
  // Invalidate all previous unused OTPs
  await supabase.from('otp_codes').update({ used: true }).eq('user_id', userId).eq('used', false);

  const { data: user, error } = await supabase.from('users').select('email, whatsapp_number').eq('id', userId).single();
  if (error || !user) {
    throw Object.assign(new Error('User not found.'), { status: 404 });
  }

  const otp = generateOtp();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  await supabase.from('otp_codes').insert({
    user_id: userId,
    whatsapp_number: user.whatsapp_number,
    otp_code: otp,
    expires_at: expiresAt,
    used: false,
    attempts: 0,
  });

  await sendOtp(user.whatsapp_number, otp);
  return { success: true };
}

/**
 * Sign in an existing user by email — sends a fresh OTP to their WhatsApp.
 * @param {{ email: string }} params
 * @returns {{ userId: string, whatsapp_number: string }}
 */
async function signinUser({ email }) {
  const { data: user, error } = await supabase
    .from('users')
    .select('id, email, whatsapp_number, is_whatsapp_verified')
    .eq('email', email)
    .single();

  if (error || !user) {
    throw Object.assign(new Error('No account found with that email. Please sign up first.'), { status: 404 });
  }

  // Reuse resendOtp — invalidates old codes, generates + sends a fresh one
  await resendOtp({ userId: user.id });

  return { userId: user.id, whatsapp_number: user.whatsapp_number };
}

module.exports = { signupUser, verifyOtp, resendOtp, signinUser, issueToken };
