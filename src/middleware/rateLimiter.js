const rateLimit = require('express-rate-limit');

// General API limiter — all /api/ routes
const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: true, message: 'Too many requests, please slow down.', code: 429 },
});

// Auth routes — stricter (5 req/min per MASTER_CONTEXT.md)
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: true, message: 'Too many auth attempts, please wait a minute.', code: 429 },
});

// Reminder trigger — 10 req/min per MASTER_CONTEXT.md
const remindLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: true, message: 'Too many reminder requests.', code: 429 },
});

module.exports = { generalLimiter, authLimiter, remindLimiter };
