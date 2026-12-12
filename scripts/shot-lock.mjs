// حساب اختبار لقفل الدخول: إيميل معروف وكلمة مرور معروفة
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
const m = new Map();
const storage = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage });
const stamp = Date.now().toString(36);
const email = `lock.${stamp}@info-cafe-test.invalid`;
const res = await c.signUp(email, 'LockTest123!');
if (!res.session) throw new Error('no session');
await c.rpc('cafe_register', { p_name: `لقطة قفل ${stamp}`, p_invite: 'LOCK01', p_pseudonym: `قفل ${stamp}` });
console.log(JSON.stringify({ email, password: 'LockTest123!' }));
