/**
 * Phase 1 Connection Tests
 * Run: node src/scripts/testConnections.js
 * Tests: Claude API, Supabase, Twilio
 */
require('dotenv').config({ path: '../../.env' });

async function testClaude() {
  console.log('\n[1/3] Testing Claude API...');
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const fakeEmails = [
    { messageId: 'abc123', subject: 'Assignment Due Tomorrow', sender: 'prof.mensah@university.edu', snippet: 'Reminder: your CS301 assignment is due tomorrow at 5PM.' },
    { messageId: 'abc124', subject: '50% off this weekend!', sender: 'promos@retailstore.com', snippet: 'Shop our biggest sale of the year.' },
    { messageId: 'abc125', subject: 'Study Group Meeting', sender: 'kwame@student.edu', snippet: 'Can we move the meeting to 3PM today?' },
  ];

  const prompt = `
You are an intelligent email priority assistant for a student.

Here are the user's unread emails:
${JSON.stringify(fakeEmails, null, 2)}

Analyze each email and return ONLY a valid JSON array. No markdown. No explanation. Just JSON.

[
  {
    "messageId": "gmail_message_id",
    "subject": "email subject",
    "sender": "sender name or email",
    "senderCategory": "professor|admin|classmate|personal|promotional",
    "importance": <integer 1-5, where 5 is most critical>,
    "reason": "one sentence why this importance score",
    "summary": "one sentence summary of what this email is about",
    "directLink": "https://mail.google.com/mail/u/0/#inbox/MESSAGE_ID"
  }
]

Return ONLY the JSON array.
`;

  const message = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  const raw = message.content[0].text;
  // Claude sometimes wraps JSON in markdown code fences — strip them
  const text = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const parsed = JSON.parse(text);

  console.log('  ✅ Claude API: OK');
  console.log(`  Ranked ${parsed.length} emails:`);
  parsed.forEach(e => console.log(`  - [${e.importance}/5] ${e.subject}`));
  return true;
}

async function testSupabase() {
  console.log('\n[2/3] Testing Supabase...');
  const { createClient } = require('@supabase/supabase-js');
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  // Try a simple read — will succeed even if tables don't exist yet (returns error, not crash)
  const { error } = await sb.from('users').select('id').limit(1);

  if (error && error.code === '42P01') {
    console.log('  ⚠️  Supabase connected but tables not created yet — run database.sql first');
  } else if (error) {
    console.log(`  ❌ Supabase error: ${error.message}`);
    return false;
  } else {
    console.log('  ✅ Supabase: connected and users table exists');
  }
  return true;
}

async function testTwilio() {
  console.log('\n[3/3] Testing Twilio WhatsApp...');
  const twilio = require('twilio');
  const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

  // Read the TWILIO_TEST_NUMBER from .env — must be an approved sandbox number
  const toNumber = process.env.TWILIO_TEST_WHATSAPP_NUMBER;
  if (!toNumber) {
    console.log('  ⚠️  Skipping Twilio send — set TWILIO_TEST_WHATSAPP_NUMBER in .env to enable');
    console.log('      Format: whatsapp:+233XXXXXXXXX (must be joined to sandbox)');
    return true;
  }

  const message = await client.messages.create({
    from: process.env.TWILIO_WHATSAPP_NUMBER,
    to: toNumber,
    body: 'Nudge backend is live ✓',
  });

  console.log(`  ✅ Twilio: message sent — SID: ${message.sid}`);
  return true;
}

async function run() {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Nudge — Phase 1 Connection Tests');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const results = { claude: false, supabase: false, twilio: false };

  try { results.claude = await testClaude(); } catch (e) { console.log(`  ❌ Claude failed: ${e.message}`); }
  try { results.supabase = await testSupabase(); } catch (e) { console.log(`  ❌ Supabase failed: ${e.message}`); }
  try { results.twilio = await testTwilio(); } catch (e) { console.log(`  ❌ Twilio failed: ${e.message}`); }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Results:');
  console.log(`  Claude API:  ${results.claude ? '✅' : '❌'}`);
  console.log(`  Supabase:    ${results.supabase ? '✅' : '❌'}`);
  console.log(`  Twilio:      ${results.twilio ? '✅' : '❌'}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

run();
