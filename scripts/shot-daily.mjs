// سكربت لقطة فقط: ينشئ حسابين مؤقتين، واحد يطلب وواحد يتفرج على «مهمة اليوم».
// الاستخدام: node scripts/shot-daily.mjs setup | post
import fs from 'node:fs';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const FILE = '/tmp/shot-daily.json';
const stamp = Date.now().toString(36);

async function make(tag, name, alias, invite) {
  const m = new Map();
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  const res = await c.signUp(`${tag}.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  if (!res.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  return { session: JSON.parse(m.get('info_cafe_session_v1')) };
}

const mode = process.argv[2] || 'setup';
if (mode === 'setup') {
  const a = await make('daily-a', `لقطة سائل ${stamp}`, `سائل ${stamp}`, 'DAILY1');
  const b = await make('daily-b', `لقطة متفرج ${stamp}`, `متفرج ${stamp}`, 'DAILY2');
  fs.writeFileSync(FILE, JSON.stringify({ a, b, stamp }));
  console.log(JSON.stringify({ requesterId: a.session.user.id, viewerId: b.session.user.id }));
} else {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const m = new Map(Object.entries({ info_cafe_session_v1: JSON.stringify(d.a.session) }));
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  c.setSessionFromTokens(d.a.session);
  const r = await c.rpc('cafe_post_request', { p_text: 'عايز أعرف أحسن مكان أشتري منه لابتوب مستعمل في مصر، وإيه اللي أراجعه قبل ما أدفع؟', p_price: 15 });
  console.log(JSON.stringify({ posted: r.id, viewerSession: d.b.session }));
}
