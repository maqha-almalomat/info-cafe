// اختبار حقيقي لتقوية الأمان على الخادم.
// التشغيل: node scripts/live-test-security.mjs
// ينشئ حسابين مؤقتين (رئيس + عضو) — احذفهما بعدها بـ supabase/cleanup-ranks-test.sql
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const stamp = Date.now().toString(36);
const out = [];
const check = (label, ok, extra = '') => { out.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`); };
const code = e => (e && e.code) || 'NO_CODE';

async function account({ name, alias, invite, tag, password = 'TestPass123!' }) {
  const m = new Map();
  const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
  const res = await c.signUp(`${tag}.${stamp}@info-cafe-test.invalid`, password);
  if (!res.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  return { c, id: JSON.parse(m.get('info_cafe_session_v1')).user.id, session: JSON.parse(m.get('info_cafe_session_v1')) };
}

try {
  const chair = await account({ name: `أمن رئيس ${stamp}`, alias: `أمن ر ${stamp}`, invite: 'SECCHAIR3', tag: 'sec-chair' });
  const memberInvite = await chair.c.rpc('cafe_create_invite');
  const member = await account({ name: `أمن عضو ${stamp}`, alias: `أمن ع ${stamp}`, invite: memberInvite, tag: 'sec-member' });

  // 1) سياسة كلمة المرور
  try { await member.c.rpc('cafe_change_own_password', { p_current: 'TestPass123!', p_new: 'short' }); check('كلمة مرور قصيرة مرفوضة', false, 'اتقبلت!'); }
  catch (e) { check('كلمة مرور قصيرة مرفوضة', code(e) === 'WEAK_PASSWORD', code(e)); }
  try { await member.c.rpc('cafe_change_own_password', { p_current: 'TestPass123!', p_new: 'abcdefgh' }); check('كلمة مرور بلا رقم مرفوضة', false, 'اتقبلت!'); }
  catch (e) { check('كلمة مرور بلا رقم مرفوضة', code(e) === 'WEAK_PASSWORD', code(e)); }
  await member.c.rpc('cafe_change_own_password', { p_current: 'TestPass123!', p_new: 'Member2026x' });
  check('كلمة مرور قوية اتقبلت', true);

  // 2) قفل المحاولات
  const before = await member.c.rpc('cafe_login_check', { p_email: `sec-member.${stamp}@info-cafe-test.invalid` });
  check('الدخول مسموح قبل المحاولات', before.allowed === true, JSON.stringify(before));
  for (let i = 0; i < 5; i++) await member.c.rpc('cafe_login_failed', { p_email: `sec-member.${stamp}@info-cafe-test.invalid` });
  const after = await member.c.rpc('cafe_login_check', { p_email: `sec-member.${stamp}@info-cafe-test.invalid` });
  check('بعد 5 محاولات فاشلة الحساب اتقفل', after.allowed === false, JSON.stringify(after));
  check('رسالة القفل عربية وواضحة', typeof after.message === 'string' && (after.message.includes('مقفول') || after.message.includes('دقيقة')), after.message);

  // 3) تغيير باسورد عضو: لازم كلمة مرور الرئيس + يتسجل
  try { await chair.c.rpc('cafe_reset_member_password', { p_id: member.id, p_current: 'غلط خالص1' }); check('تغيير باسورد عضو بكلمة سر غلط مرفوض', false, 'اتقبل!'); }
  catch (e) { check('تغيير باسورد عضو بكلمة سر غلط مرفوض', code(e) === 'WRONG_PASSWORD', code(e)); }
  const r = await chair.c.rpc('cafe_reset_member_password', { p_id: member.id, p_current: 'TestPass123!' });
  check('تغيير باسورد العضو بكلمة سر الرئيس نجح', !!r.password && r.password.length >= 11, `${r.password.length} حرف`);
  check('كلمة المرور الجديدة فيها حرف ورقم', /[A-Za-z]/.test(r.password) && /[0-9]/.test(r.password));

  // 4) التسجيل بالدعوة بس
  const raw = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cafe_invite_status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ p_code: 'ZZZZZZZZ' }),
  });
  const st = await raw.json();
  check('دعوة غلط مرفوضة من غير تسجيل دخول', st.valid === false, JSON.stringify(st));

  console.log(`\nالنتيجة: ${out.filter(Boolean).length}/${out.length}`);
} catch (e) {
  console.log('FAIL — الاستثناء:', e && e.message, e && e.code);
}
