import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
const r = await fetch(`${SUPABASE_URL}/auth/v1/signup`, { method: 'POST',
  headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `pw6.${Date.now().toString(36)}@info-cafe-test.invalid`, password: 'Ab1234' }) });
const t = await r.text();
console.log('RAW_SIGNUP_6CHARS', r.status, t.slice(0, 200));
