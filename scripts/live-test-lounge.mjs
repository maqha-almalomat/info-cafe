// اختبار حقيقي للدردشة العامة (المرحلة 3) على الخادم نفسه.
// التشغيل: node scripts/live-test-lounge.mjs
// يحتاج حسابات الاختبار الموجودة من live-test-chat.mjs (أ، ب، رئيس تجربة) ودعوة CHAIRTEST1.
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const out = [];
const check = (label, ok, extra = '') => { out.push({ label, ok: !!ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`); };
const errCode = e => (e && e.code) || 'NO_CODE';
const login = async email => { const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() }); await c.signInWithPassword(email, 'TestPass123!'); return c; };
const stamp = Date.now().toString(36);
const payloads = [];
const note = p => { payloads.push(JSON.stringify(p)); return p; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  const A = await login(process.env.LIVE_A || 'chat-a.mxj9qj6i@info-cafe-test.invalid');
  const B = await login(process.env.LIVE_B || 'chat-b.mxj9qj6i@info-cafe-test.invalid');
  const C = await login(process.env.LIVE_CHAIR || 'chat-chair.mxj9qj6i@info-cafe-test.invalid');

  // حساب بلا ملف: لا يقرأ ولا يكتب
  const ghost = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
  await ghost.signUp(`lounge-ghost.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  let gRead = null, gWrite = null;
  try { await ghost.rpc('cafe_lounge_list'); } catch (e) { gRead = e; }
  try { await ghost.rpc('cafe_lounge_send', { p_text: 'أنا بلا ملف' }); } catch (e) { gWrite = e; }
  check('حساب بلا ملف لا يقرأ الدردشة العامة', errCode(gRead) === 'NO_USER', errCode(gRead));
  check('حساب بلا ملف لا يكتب في الدردشة العامة', errCode(gWrite) === 'NO_USER', errCode(gWrite));

  // الرسائل
  const m1 = await A.rpc('cafe_lounge_send', { p_text: 'أهلاً بيكم في المقهى ☕ أول مرة أدخل الفصل ده.' });
  check('عضو يكتب في المقهى', !!m1.id, String(m1.id));

  let gapErr = null;
  try { await A.rpc('cafe_lounge_send', { p_text: 'رسالة تانية على طول' }); } catch (e) { gapErr = e; }
  check('الرسالة ورا التانية على طول مرفوضة (٣ ثواني)', errCode(gapErr) === 'RATE_LIMIT', errCode(gapErr));

  let longErr = null;
  try { await B.rpc('cafe_lounge_send', { p_text: 'ط'.repeat(301) }); } catch (e) { longErr = e; }
  check('رسالة أطول من ٣٠٠ حرف مرفوضة', errCode(longErr) === 'BAD_TEXT', errCode(longErr));

  await sleep(3200);
  const m2 = await B.rpc('cafe_lounge_send', { p_text: 'أهلاً! أنا قمر، بساعد في الطلبات اللي عن المعلومات.' });
  check('عضو تاني يكتب بعد ما يستنى', !!m2.id, String(m2.id));

  const list = note(await A.rpc('cafe_lounge_list'));
  check('الرسالتين ظاهرين', list.messages.length >= 2, list.messages.length);
  const mine = list.messages.find(m => m.id === m1.id), other = list.messages.find(m => m.id === m2.id);
  check('رسالتي أنا ورسالته مش أنا', mine && mine.mine === true && other && other.mine === false);
  check('الاسم المستعار يظهر للكاتب التاني', other && other.pseudonym === 'قمر', other && other.pseudonym);
  check('me اسمي المستعار', list.me === 'نجمة', list.me);

  // الحذف لرئيس المجلس فقط
  let delErr = null;
  try { await A.rpc('cafe_lounge_delete', { p_id: m2.id }); } catch (e) { delErr = e; }
  check('العضو العادي لا يحذف رسائل', errCode(delErr) === 'NOT_CHAIR', errCode(delErr));
  await C.rpc('cafe_lounge_delete', { p_id: m1.id });
  const after = note(await A.rpc('cafe_lounge_list'));
  check('رئيس المجلس حذف رسالة', !after.messages.some(m => m.id === m1.id));

  const names = ['دردشة صاحب الطلب', 'دردشة المجيب', 'احمد'];
  const leak = payloads.find(p => names.some(n => p.includes(n)));
  check('الاسم الحقيقي لا يظهر في أي رد', !leak, leak ? leak.slice(0, 140) : '');

  const failed = out.filter(o => !o.ok);
  console.log('\nSUMMARY ' + JSON.stringify({ pass: out.length - failed.length, fail: failed.length, failed }));
  if (failed.length) process.exitCode = 1;
} catch (e) {
  console.log('ERROR ' + (e && (e.stack || e.message)));
  process.exitCode = 1;
}
