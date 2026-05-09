-- ============================================================
-- NUDGE — Supabase Database Schema
-- Run this entire file in Supabase → SQL Editor → Run
-- ============================================================

-- ─── TABLE 1: users ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 text        NOT NULL,
  email                text        NOT NULL UNIQUE,
  whatsapp_number      text        NOT NULL,
  is_whatsapp_verified boolean     DEFAULT false,
  timezone             text        NOT NULL,
  created_at           timestamptz DEFAULT now(),
  updated_at           timestamptz DEFAULT now()
);

-- ─── TABLE 2: connected_accounts ────────────────────────────
CREATE TABLE IF NOT EXISTS connected_accounts (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gmail_address           text        NOT NULL,
  encrypted_access_token  text        NOT NULL,
  encrypted_refresh_token text        NOT NULL,
  token_expiry            timestamptz NOT NULL,
  created_at              timestamptz DEFAULT now()
);

-- ─── TABLE 3: reminder_settings ─────────────────────────────
CREATE TABLE IF NOT EXISTS reminder_settings (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connected_account_id uuid        NOT NULL REFERENCES connected_accounts(id),
  active_status        boolean     DEFAULT false,
  reminder_times       text[]      NOT NULL,
  frequency            text        NOT NULL,
  created_at           timestamptz DEFAULT now(),
  updated_at           timestamptz DEFAULT now()
);

-- ─── TABLE 4: email_logs ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS email_logs (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connected_account_id    uuid        NOT NULL REFERENCES connected_accounts(id),
  summary_sent            text        NOT NULL,
  email_breakdown         jsonb       NOT NULL DEFAULT '[]',
  delivery_status         text        DEFAULT 'pending',
  emails_processed_count  integer     DEFAULT 0,
  created_at              timestamptz DEFAULT now()
);

-- ─── TABLE 5: otp_codes ─────────────────────────────────────────────────────
-- Stores temporary WhatsApp OTP codes. Backend-only access via service key.
CREATE TABLE IF NOT EXISTS otp_codes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  whatsapp_number  text        NOT NULL,
  otp_code         text        NOT NULL,
  expires_at       timestamptz NOT NULL,
  used             boolean     DEFAULT false,
  attempts         integer     DEFAULT 0,
  created_at       timestamptz DEFAULT now()
);

-- ─── ROW LEVEL SECURITY ──────────────────────────────────────
ALTER TABLE users              ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_codes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE connected_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_settings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_logs         ENABLE ROW LEVEL SECURITY;

-- Users own their own row in users table
CREATE POLICY "users_own_data" ON users
  FOR ALL USING (auth.uid() = id);

-- Users own their connected accounts
CREATE POLICY "users_own_accounts" ON connected_accounts
  FOR ALL USING (auth.uid() = user_id);

-- Users own their reminder settings
CREATE POLICY "users_own_settings" ON reminder_settings
  FOR ALL USING (auth.uid() = user_id);

-- Users own their email logs
CREATE POLICY "users_own_logs" ON email_logs
  FOR ALL USING (auth.uid() = user_id);

-- OTP codes: backend service role only (no RLS policy needed — service key bypasses RLS)
-- Deny all direct client access to otp_codes for security
CREATE POLICY "no_direct_otp_access" ON otp_codes
  FOR ALL USING (false);

-- ─── INDEXES ─────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_connected_accounts_user_id
  ON connected_accounts(user_id);

CREATE INDEX IF NOT EXISTS idx_reminder_settings_user_id
  ON reminder_settings(user_id);

CREATE INDEX IF NOT EXISTS idx_reminder_settings_active
  ON reminder_settings(active_status)
  WHERE active_status = true;

CREATE INDEX IF NOT EXISTS idx_email_logs_user_id
  ON email_logs(user_id);

CREATE INDEX IF NOT EXISTS idx_email_logs_created_at
  ON email_logs(created_at DESC);

-- ─── DONE ────────────────────────────────────────────────────
-- After running this, go to:
-- Supabase → Authentication → Providers → Google → Enable
-- Add your GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
-- ─────────────────────────────────────────────────────────────
