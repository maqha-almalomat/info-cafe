// اختبار حقيقي لكلمة المرور من غير إيميل على الخادم نفسه.
// التشغيل: node scripts/live-test-password.mjs
// يحتاج: «تأكيد البريد» مقفولًا، ودعوة رئيس مجلس مؤقتة باسم CHAIRTEST1.
// ينشئ حسابين تجريبيين — احذفهما بعدها بـ supabase/cleanup-password-test.sql
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const stamp = Date.now().toString(36);
const DOMAIN = process.env.LIVE_EMAIL_DOMAIN || 'info-cafe-test.invalid';
const out = [];
const check = (label, ok, extra = '') => { out.push({ label, ok: !!ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`); };
const errCode = e => (e && e.code) || 'NO_CODE';
const newClient = () => new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });

async function account({ name, alias, invite, tag, password = 'TestPass123!' }) {
  const client = newClient();
  const email = `${tag}.${stamp}@${DOMAIN}`;
  const res = await client.signUp(email, password);
  if (!res.session) throw new Error('لا توجد جلسة من التسجيل: تأكيد البريد مفعّل؟');
  await client.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  return { client, email, password };
}

try {
  const chair = await account({ name: 'كلمة سر رئيس', alias: 'رئيس كلمة السر', invite: 'CHAIRTEST1', tag: 'pw-chair' });
  const chairId = (await chair.client.rpc('cafe_view')).me.id;
  const inv = await chair.client.rpc('cafe_create_invite');
  const a = await account({ name: 'كلمة سر عضو', alias: 'عضو كلمة السر', invite: inv, tag: 'pw-a' });

  let e1 = null;
  try { await a.client.rpc('cafe_change_own_password', { p_current: 'غلط خالص', p_new: 'NewPass456!' }); } catch (e) { e1 = e; }
  check('كلمة حالية غلط → مرفوض', errCode(e1) === 'WRONG_PASSWORD', errCode(e1));

  let e2 = null;
  try { await a.client.rpc('cafe_change_own_password', { p_current: a.password, p_new: '123' }); } catch (e) { e2 = e; }
  check('كلمة جديدة قصيرة → مرفوضة', errCode(e2) === 'BAD_PASSWORD', errCode(e2));

  await a.client.rpc('cafe_change_own_password', { p_current: a.password, p_new: 'NewPass456!' });
  check('العضو غيّر كلمته بكلمته الحالية', true);

  const relog = newClient();
  await relog.signInWithPassword(a.email, 'NewPass456!');
  const v = await relog.rpc('cafe_view');
  check('الدخول بكلمة المرور الجديدة شغال', !!v && !!v.me && v.me.name === 'كلمة سر عضو', v?.me?.name);

  let e3 = null;
  try { await newClient().signInWithPassword(a.email, a.password); } catch (e) { e3 = e; }
  check('كلمة المرور القديمة بقت مرفوضة', !!e3, errCode(e3));

  let e4 = null;
  try { await a.client.rpc('cafe_reset_member_password', { p_id: chairId }); } catch (e) { e4 = e; }
  check('عضو عادي لا يعمل كلمة مرور لغيره', errCode(e4) === 'NOT_CHAIR', errCode(e4));
  let e5 = null;
  try { await a.client.rpc('cafe_members'); } catch (e) { e5 = e; }
  check('عضو عادي لا يرى قائمة الأعضاء', errCode(e5) === 'NOT_CHAIR', errCode(e5));

  const members = await chair.client.rpc('cafe_members');
  check('رئيس المجلس يرى الأعضاء', Array.isArray(members) && members.length >= 2, members && members.length);
  const target = members.find(m => m.pseudonym === 'عضو كلمة السر');
  const reset = await chair.client.rpc('cafe_reset_member_password', { p_id: target.id });
  check('كلمة المرور الجديدة رجعت مرة واحدة', !!(reset && reset.password && reset.password.length >= 8), reset && reset.password ? reset.password.length + ' حرف' : 'فاضية');
  check('كلمة المرور الجديدة مش زي القديمة', reset.password !== 'NewPass456!');

  const relog2 = newClient();
  await relog2.signInWithPassword(a.email, reset.password);
  const v2 = await relog2.rpc('cafe_view');
  check('العضو دخل بكلمة المرور اللي عملها رئيس المجلس', !!v2 && !!v2.me && v2.me.name === 'كلمة سر عضو', v2?.me?.name);

  const members2 = await chair.client.rpc('cafe_members');
  check('القائمة ما فيها أي كلمة مرور', !JSON.stringify(members2).includes(reset.password));

  const fails = out.filter(r => !r.ok).length;
  console.log(`\n${out.length - fails}/${out.length} نجحت`);
  process.exit(fails ? 1 : 0);
} catch (e) {
  console.log('FAIL — توقف الاختبار:', e && (e.code || e.message));
  process.exit(2);
}
