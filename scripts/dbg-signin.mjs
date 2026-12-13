import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
try { const r = await c.signInWithPassword('qa-a.mxlojnlv@info-cafe-test.invalid', 'TestPass123!'); console.log('OK', JSON.stringify(r)); }
catch (e) { console.log('ERR', e.code, e.message); }
