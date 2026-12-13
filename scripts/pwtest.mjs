import { SupabaseClient } from '/home/sandbox/repo/src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '/home/sandbox/repo/src/config.js';
const mem = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) } });
try {
  const r = await c.signUp(`pw6.${Date.now().toString(36)}@info-cafe-test.invalid`, 'Ab1234');
  console.log('SIX_CHAR_SIGNUP', r && r.session ? 'ACCEPTED (bad)' : 'no-session');
} catch (e) { console.log('SIX_CHAR_SIGNUP rejected:', e.code || '', e.message); }
