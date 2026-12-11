// سكربت لقطة/اختبار للإشعارات: حسابين، واحد يطلب والتاني يجاوب ويسلّم.
// الاستخدام: node scripts/shot-notif.mjs setup | run
import fs from 'node:fs';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const FILE = '/tmp/shot-notif.json';
const stamp = Date.now().toString(36);
const mkClient = sess => {
  const m = new Map();
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  if (sess) c.setSessionFromTokens(sess);
  return { c, m };
};
async function make(tag, name, alias, invite) {
  const { c, m } = mkClient();
  const res = await c.signUp(`${tag}.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  if (!res.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  const v = await c.rpc('cafe_view');
  return { session: JSON.parse(m.get('info_cafe_session_v1')), id: v.me.id };
}

const mode = process.argv[2] || 'setup';
if (mode === 'setup') {
  const a = await make('nf-a', `لقطة إشعار سائل ${stamp}`, `سائل ${stamp}`, 'NOTIF1');
  const b = await make('nf-b', `لقطة إشعار مجيب ${stamp}`, `مجيب ${stamp}`, 'NOTIF2');
  fs.writeFileSync(FILE, JSON.stringify({ a, b, stamp }));
  console.log(JSON.stringify({ requesterId: a.id, solverId: b.id }));
} else if (mode === 'post') {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const A = mkClient(d.a.session).c;
  const r = await A.rpc('cafe_post_request', { p_text: 'سؤال تاني للإشعار: إيه أحسن وقت تزور فيه الإسكندرية؟', p_price: 5 });
  fs.writeFileSync(FILE, JSON.stringify({ ...d, req: r.id }));
  console.log(JSON.stringify({ posted: r.id, session: d.a.session }));
} else if (mode === 'deliver') {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const B = mkClient(d.b.session).c;
  await B.rpc('cafe_claim_request', { p_id: d.req });
  await B.rpc('cafe_deliver_answer', { p_id: d.req, p_text: 'في الربيع، من مارس لمايو، الجو حلو.' });
  console.log(JSON.stringify({ delivered: d.req }));
} else {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const A = mkClient(d.a.session).c, B = mkClient(d.b.session).c;
  const r = await A.rpc('cafe_post_request', { p_text: 'سؤال للإشعار: إيه أحسن وقت تزور فيه الإسكندرية؟', p_price: 5 });
  await B.rpc('cafe_claim_request', { p_id: r.id });
  await B.rpc('cafe_deliver_answer', { p_id: r.id, p_text: 'في الربيع، من مارس لمايو، الجو حلو.' });
  const va = await A.rpc('cafe_view');
  console.log(JSON.stringify({ request: r.id, status: va.mine[0].status, session: d.a.session }));
}
