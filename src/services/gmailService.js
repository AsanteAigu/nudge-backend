const { google } = require('googleapis');
const jwt = require('jsonwebtoken');
const supabase = require('../config/supabase');
const { encrypt, decrypt } = require('../utils/encryption');

function getOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

/**
 * Generate the Google OAuth consent URL.
 * Embeds a signed state token containing userId so the callback can associate tokens.
 * @param {string} userId
 * @returns {string} authorization URL
 */
/**
 * @param {string} userId
 * @param {string} [returnTo='onboarding'] - 'onboarding' | 'settings' — where to redirect after OAuth
 */
function getAuthUrl(userId, returnTo = 'onboarding') {
  const oauth2Client = getOAuth2Client();

  // Embed returnTo in state so the callback knows where to send the user
  const state = jwt.sign({ userId, returnTo }, process.env.JWT_SECRET, { expiresIn: '10m' });

  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // always force consent to guarantee a fresh refresh_token with correct scopes
    scope: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    state,
  });
}

/**
 * Exchange OAuth code for tokens, encrypt them, save to connected_accounts.
 * @param {string} code - Authorization code from Google callback
 * @param {string} state - Signed JWT state containing userId
 * @returns {string} userId
 */
async function handleOAuthCallback(code, state) {
  // Verify state token
  let payload;
  try {
    payload = jwt.verify(state, process.env.JWT_SECRET);
  } catch {
    throw Object.assign(new Error('Invalid or expired OAuth state. Please try connecting Gmail again.'), { status: 400 });
  }

  const { userId } = payload;

  // Exchange code for tokens
  const oauth2Client = getOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.refresh_token) {
    throw Object.assign(new Error('Google did not return a refresh token. Please revoke access at myaccount.google.com and try again.'), { status: 400 });
  }

  // Get user's Gmail address
  oauth2Client.setCredentials(tokens);
  const gmail = google.oauth2({ version: 'v2', auth: oauth2Client });
  const { data: profile } = await gmail.userinfo.get();
  const gmailAddress = profile.email;

  // Encrypt tokens before saving — AES-256-GCM
  const encryptedAccessToken = encrypt(tokens.access_token);
  const encryptedRefreshToken = encrypt(tokens.refresh_token);
  const tokenExpiry = new Date(tokens.expiry_date).toISOString();

  // Upsert connected_accounts (replace if Gmail was already connected)
  const { data: existing } = await supabase
    .from('connected_accounts')
    .select('id')
    .eq('user_id', userId)
    .eq('gmail_address', gmailAddress)
    .single();

  if (existing) {
    await supabase.from('connected_accounts').update({
      encrypted_access_token: encryptedAccessToken,
      encrypted_refresh_token: encryptedRefreshToken,
      token_expiry: tokenExpiry,
    }).eq('id', existing.id);
  } else {
    await supabase.from('connected_accounts').insert({
      user_id: userId,
      gmail_address: gmailAddress,
      encrypted_access_token: encryptedAccessToken,
      encrypted_refresh_token: encryptedRefreshToken,
      token_expiry: tokenExpiry,
    });
  }

  return userId;
}

/**
 * Fetch unread emails for a user from Gmail API.
 * Handles token refresh if access_token is expired.
 * @param {string} connectedAccountId
 * @returns {Array<{ messageId, subject, sender, snippet }>}
 */
async function fetchUnreadEmails(connectedAccountId) {
  const { data: account, error } = await supabase
    .from('connected_accounts')
    .select('*')
    .eq('id', connectedAccountId)
    .single();

  if (error || !account) {
    throw new Error('Connected account not found.');
  }

  const oauth2Client = getOAuth2Client();
  let accessToken = decrypt(account.encrypted_access_token);
  const refreshToken = decrypt(account.encrypted_refresh_token);

  // Refresh if expired
  if (new Date() >= new Date(account.token_expiry)) {
    oauth2Client.setCredentials({ refresh_token: refreshToken });
    const { credentials } = await oauth2Client.refreshAccessToken();
    accessToken = credentials.access_token;

    // Save refreshed token back (encrypted)
    await supabase.from('connected_accounts').update({
      encrypted_access_token: encrypt(accessToken),
      token_expiry: new Date(credentials.expiry_date).toISOString(),
    }).eq('id', connectedAccountId);
  }

  oauth2Client.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  // Fetch unread messages
  const listRes = await gmail.users.messages.list({
    userId: 'me',
    q: 'is:unread',
    maxResults: 20,
  });

  const messages = listRes.data.messages || [];
  if (messages.length === 0) return [];

  // Fetch details for each message
  const emails = await Promise.all(
    messages.map(async ({ id }) => {
      const msg = await gmail.users.messages.get({
        userId: 'me',
        id,
        format: 'metadata',
        metadataHeaders: ['Subject', 'From'],
      });

      const headers = msg.data.payload?.headers || [];
      const subject = headers.find(h => h.name === 'Subject')?.value || '(No Subject)';
      const from = headers.find(h => h.name === 'From')?.value || 'Unknown';

      return {
        messageId: id,
        subject,
        sender: from,
        snippet: msg.data.snippet || '',
      };
    })
  );

  return emails;
}

/**
 * Build a direct Gmail deep link for a message ID.
 * @param {string} messageId
 * @returns {string}
 */
function buildGmailLink(messageId) {
  return `https://mail.google.com/mail/u/0/#all/${messageId}`;
}

module.exports = { getAuthUrl, handleOAuthCallback, fetchUnreadEmails, buildGmailLink };
