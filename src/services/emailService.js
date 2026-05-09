const { google } = require('googleapis');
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
 * Fetch unread emails from Gmail API since a given timestamp.
 * @param {string} accessToken - Plaintext (already decrypted) access token
 * @param {Date|null} lastReminderTime - Fetch emails after this time; null = last 24h
 * @returns {Array<{ messageId, subject, sender, snippet }>}
 */
async function fetchUnreadEmails(accessToken, lastReminderTime) {
  const oauth2Client = getOAuth2Client();
  oauth2Client.setCredentials({ access_token: accessToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  // Build query: unread + after lastReminderTime (Unix epoch seconds)
  let query = 'is:unread';
  if (lastReminderTime) {
    const epochSeconds = Math.floor(new Date(lastReminderTime).getTime() / 1000);
    query += ` after:${epochSeconds}`;
  } else {
    // Default: last 24 hours
    const yesterday = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
    query += ` after:${yesterday}`;
  }

  const listRes = await gmail.users.messages.list({
    userId: 'me',
    q: query,
    maxResults: 20,
  });

  const messages = listRes.data.messages || [];
  if (messages.length === 0) return [];

  // Fetch subject + sender for each message in parallel
  const emails = await Promise.all(
    messages.map(async ({ id }) => {
      try {
        const msg = await gmail.users.messages.get({
          userId: 'me',
          id,
          format: 'metadata',
          metadataHeaders: ['Subject', 'From'],
        });

        const headers = msg.data.payload?.headers || [];
        const subject = headers.find(h => h.name === 'Subject')?.value || '(No Subject)';
        const sender = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';

        return {
          messageId: id,
          subject,
          sender,
          snippet: msg.data.snippet || '',
        };
      } catch {
        return null; // Skip individual message fetch failures
      }
    })
  );

  return emails.filter(Boolean);
}

/**
 * Decrypt, refresh, re-encrypt, and save a new access token.
 * @param {string} connectedAccountId - UUID from connected_accounts table
 * @returns {string} Decrypted new access token (ready to use with Gmail API)
 */
async function refreshAccessToken(connectedAccountId) {
  const { data: account, error } = await supabase
    .from('connected_accounts')
    .select('encrypted_refresh_token')
    .eq('id', connectedAccountId)
    .single();

  if (error || !account) {
    throw new Error(`Connected account ${connectedAccountId} not found for token refresh.`);
  }

  const refreshToken = decrypt(account.encrypted_refresh_token);

  const oauth2Client = getOAuth2Client();
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  const { credentials } = await oauth2Client.refreshAccessToken();
  const newAccessToken = credentials.access_token;
  const newExpiry = new Date(credentials.expiry_date).toISOString();

  // Encrypt and persist the new access token
  await supabase.from('connected_accounts').update({
    encrypted_access_token: encrypt(newAccessToken),
    token_expiry: newExpiry,
  }).eq('id', connectedAccountId);

  return newAccessToken; // return plaintext — used immediately by scheduler
}

/**
 * Build a direct Gmail deep link for a given message ID.
 * @param {string} messageId
 * @returns {string}
 */
function buildGmailLink(messageId) {
  return `https://mail.google.com/mail/u/0/#all/${messageId}`;
}

module.exports = { fetchUnreadEmails, refreshAccessToken, buildGmailLink };
