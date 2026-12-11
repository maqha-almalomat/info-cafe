// سكربت لقطة للبحث: حساب واحد بثلاث طلبات بكلمات مختلفة.
import fs from 'node:fs';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const FILE = '/tmp/shot-search.json';
const stamp = Date.now().toString(36);
const mode = process.argv[2] || 'setup';
if (mode === 'setup') {
  const m = new Map();
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  const res = await c.signUp(`search.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  if (!res.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: `لقطة بحث ${stamp}`, p_invite: 'SEARCH1', p_pseudonym: `باحث ${stamp}` });
  const sess = JSON.parse(m.get('info_cafe_session_v1'));
  fs.writeFileSync(FILE, JSON.stringify({ session: sess }));
  console.log(JSON.stringify({ ok: true }));
} else {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const m = new Map();
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  c.setSessionFromTokens(d.session);
  const texts = [
    'محتاج أعرف أفضل مكان لصيانة اللابتوب في المنيا',
    'عايز كورس إنجليزي مجاني أونلاين للمبتدئين',
    'إيه أرخص طريقة للسفر من المنيا للقاهرة الصبح؟',
  ];
  for (const t of texts) await c.rpc('cafe_post_request', { p_text: t, p_price: 5 });
  console.log(JSON.stringify({ posted: texts.length }));
}
