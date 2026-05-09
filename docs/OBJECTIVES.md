# ✅ BACKEND OBJECTIVES — Nudge
> Work phases in strict order. Never skip ahead.
> [ ] not started | [~] in progress | [x] complete | [!] blocked
> NEVER remove entries. Only update status and append notes.

---

## 🔴 PHASE 1 — Setup & Foundation
> Goal: Server boots. DB connected. Security configured. Claude API tested.

- [x] Initialize Node.js + Express project (if not already done)
- [x] Install all dependencies: express, cors, dotenv, helmet, express-rate-limit, express-validator, @anthropic-ai/sdk, @supabase/supabase-js, googleapis, twilio, node-cron, crypto (built-in)
- [x] **FIRST ACTION:** Verify .env exists and is in .gitignore before anything else
- [x] Create server.js with: helmet(), cors(), express.json(), rate limiting, global error handler
- [x] Create src/config/supabase.js — Supabase client with service key
- [x] Create src/config/anthropic.js — Anthropic client
- [x] Create src/utils/encryption.js — AES-256-GCM encrypt/decrypt functions
- [x] Create src/middleware/auth.js — JWT verification middleware
- [x] Create src/middleware/validate.js — express-validator error handler
- [x] Create src/middleware/rateLimiter.js — different limiters for auth vs general routes
- [x] Create Supabase tables: users, connected_accounts, reminder_settings, email_logs — SQL in src/config/database.sql
- [x] Enable RLS on all 4 tables with policies from MASTER_CONTEXT.md — in database.sql
- [x] Add all database indexes from MASTER_CONTEXT.md — in database.sql
- [ ] Enable Google OAuth in Supabase Auth dashboard — MANUAL STEP: Supabase → Auth → Providers → Google
- [x] Test Claude API: 3 emails ranked, importance scores correct ✅
- [x] Test Supabase: connected, users table confirmed ✅
- [x] Test Twilio: configured — add TWILIO_TEST_WHATSAPP_NUMBER to .env and rerun testConnections.js for live send

**Phase 1 Checkpoint → wait for "proceed"**

---

## 🟡 PHASE 2 — Auth & User Routes
> Goal: Signup, OTP verification, Gmail OAuth all working end-to-end.

- [x] Build POST /api/auth/signup — name, email, whatsapp_number (E.164), timezone validated, OTP sent ✅
- [x] Build POST /api/auth/verify-otp — OTP validated, TTL checked, JWT_SECRET token issued ✅
- [x] Build POST /api/auth/resend-otp — invalidates old codes, resends new OTP ✅
- [x] Build GET /api/auth/gmail — CSRF-safe state JWT, redirects to Google consent screen ✅
- [x] Build GET /api/auth/gmail/callback — exchanges code, encrypts both tokens AES-256-GCM, upserts connected_accounts ✅
- [x] Build POST /api/settings — validates reminder_times[], frequency, connected_account_id, upserts reminder_settings ✅
- [x] Build PATCH /api/settings/toggle — flips active_status, returns new status ✅
- [x] Build GET /api/settings — returns settings + gmail_address join ✅
- [x] Build GET /api/dashboard — totalEmailsSummarized, totalRemindersSent, urgentEmailsCaught, recentLogs ✅
- [x] Build POST /api/webhooks/twilio — STOP handler, deactivates by whatsapp_number ✅

**Phase 2 Checkpoint → wait for "proceed"**

---

## 🟢 PHASE 3 — Scheduler & Core Pipeline
> Goal: Scheduler fires. Emails fetched. Claude ranks them. WhatsApp sent. Logs saved.

- [x] Create src/services/emailService.js — fetchUnreadEmails (is:unread after:{epoch}, max 20), refreshAccessToken (decrypt→Google→encrypt→save), buildGmailLink ✅
- [x] Create src/services/claudeService.js — rankEmails with EXACT MASTER_CONTEXT prompt, fence stripping, 3-layer fallback, importance sort ✅
- [x] Create src/services/twilioService.js — formatReminderMessage (🔴🟡🟢 grouping, display name extraction, STOP footer), sendWhatsAppMessage ✅
- [x] Create src/services/schedulerService.js — fetchActiveUsers (join), isTimeToRemind (UTC→local ±5min), runReminderPipeline (7 steps, per-user try/catch, failure logged) ✅
- [x] Create src/config/scheduler.js — node-cron */15 * * * *, startScheduler exported, called in server.js on boot ✅
- [x] POST /api/webhooks/twilio — STOP handler (built Phase 2, confirmed complete) ✅

**Phase 3 Checkpoint → wait for "proceed"**

---

## 🔵 PHASE 4 — Polish & Deploy
> Goal: Bug-free, deployed on Render, scheduler confirmed running.

- [ ] Test full reminder pipeline end-to-end with real Gmail account
- [ ] Confirm token refresh works when access token is expired
- [ ] Test STOP webhook handler
- [ ] Fix all unhandled promise rejections
- [ ] Add request logging middleware (morgan or custom)
- [ ] Set NODE_ENV=production in Render environment variables
- [ ] Deploy to Render — confirm server boots
- [ ] Confirm node-cron is firing on Render (check logs)
- [ ] Test deployed backend with frontend
- [ ] Confirm WhatsApp messages arrive with correct formatting and links

**Phase 4 Checkpoint → ready to demo**

---

## 📝 Update Log
| Session | Update |
|---------|--------|
| Hackathon Prep — May 2026 | All objectives created. Ready to build. |
| Phase 1 — May 2026 | Phase 1 complete. All backend files created. Claude ✅ Supabase ✅ Twilio ✅ (send pending test number). Google OAuth needs manual enable in Supabase dashboard. |
| Phase 2 — May 2026 | Phase 2 complete. All 9 routes built (Routes→Controllers→Services). JWT auth via JWT_SECRET. Gmail OAuth CSRF-safe. AES-256-GCM token encryption. otp_codes table added to schema. |
| Phase 3 — May 2026 | Phase 3 complete. Full reminder pipeline: emailService + claudeService + twilioService (formatter) + schedulerService + scheduler.js. Server boots with scheduler confirmed. |
