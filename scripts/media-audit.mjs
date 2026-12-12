// فحص يومي: عدد ملفات المرفقات في المخزن مقابل عدد الصفوف اللي بتشاور عليها.
// بيطلع تنبيه (exit 1) لو فيه ملف ناقص أو ملف يتيم.
//
// التشغيل بحساب رئيس المجلس (هو الوحيد اللي مسموح له بالفحص):
//   INFO_CAFE_CHAIR_EMAIL=... INFO_CAFE_CHAIR_PASSWORD=... node scripts/media-audit.mjs
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const email = process.env.INFO_CAFE_CHAIR_EMAIL;
const password = process.env.INFO_CAFE_CHAIR_PASSWORD;
if (!email || !password) { console.error('لازم INFO_CAFE_CHAIR_EMAIL و INFO_CAFE_CHAIR_PASSWORD.'); process.exit(2); }

const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const store = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(store) });
await c.signInWithPassword(email, password);

const r = await c.rpc('cafe_media_audit');
console.log(JSON.stringify(r, null, 2));
if (!r.ok) {
  console.error(`تنبيه: ${r.missing_files.length} ملف ناقص من المخزن، ${r.orphan_files.length} ملف يتيم.`);
  process.exit(1);
}
console.log('تمام: كل صف ليه ملف، وكل ملف ليه صف.');
