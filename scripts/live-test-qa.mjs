// اختبار حي لمهام النقاط الست (الأسئلة والجوائز) على الخادم الحقيقي.
// التشغيل: node scripts/live-test-qa.mjs a   (يسجّل أ)  ثم SQL  ثم  node scripts/live-test-qa.mjs b  ثم c
// ينشئ حسابات تجريبية بحتة — لازم تتشال بعدها (supabase/cleanup-qa-test.sql).
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
import fs from 'node:fs';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const STATE = '/tmp/qa-test-state.json';
const phase0 = process.argv[2] || 'a';
const stamp = process.env.QA_STAMP || (phase0 !== 'a' && fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')).stamp : Date.now().toString(36));
const DOMAIN = process.env.LIVE_EMAIL_DOMAIN || 'info-cafe-test.invalid';
const check = (label, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`);
const newClient = () => new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
const codeOf = e => (e && e.code) || 'NO_CODE';
const words = n => Array.from({ length: n }, (_, i) => 'كلمة' + (i + 1)).join(' ');

async function account({ name, alias, invite, tag }) {
  const client = newClient();
  const email = `${tag}.${stamp}@${DOMAIN}`;
  const res = await client.signUp(email, 'TestPass123!');
  if (!res.session) throw new Error('لا توجد جلسة من التسجيل: تأكيد البريد مفعّل؟');
  await client.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  const v = await client.rpc('cafe_view');
  return { client, email, id: v.me.id, v };
}
const pts = async c => (await c.rpc('cafe_view')).points;

const phase = phase0;

try {
  if (phase === 'a') {
    const A = await account({ name: `اختبار أ ${stamp}`, alias: `ت أ ${stamp}`, invite: 'QATEST1', tag: 'qa-a' });
    fs.writeFileSync(STATE, JSON.stringify({ stamp, A: { id: A.id, email: A.email } }));
    console.log('A_ID=' + A.id);
    console.log('A_POINTS=' + A.v.points);
  }

  if (phase === 'b') {
    const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const login = async (email) => { const c = newClient(); const r = await c.signInWithPassword(email, 'TestPass123!'); if (!r) throw new Error('دخول فشل ' + email); return c; };
    const aC = await login(st.A.email);
    const B = await account({ name: `اختبار ب ${stamp}`, alias: `ت ب ${stamp}`, invite: 'QATEST2', tag: 'qa-b' });
    const C = await account({ name: `اختبار ج ${stamp}`, alias: `ت ج ${stamp}`, invite: 'QATEST3', tag: 'qa-c' });
    const D = await account({ name: `اختبار د ${stamp}`, alias: `ت د ${stamp}`, invite: 'QATEST4', tag: 'qa-d' });
    check('ب اتسجل ودعوة أ اتسجلت عليه', true, JSON.stringify({ B: B.id }));
    check('ب بيبدأ من صفر', (await pts(B.client)) === 0);

    // أ يسأل
    const q = await aC.rpc('cafe_qa_ask', { p_text: 'سؤال اختبار: ليه السما زرقا في النهار وبتغمق بالليل؟' });
    check('أ نشر سؤال', !!q.id, JSON.stringify(q));

    try { await aC.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(30) }); check('أ يجاوب على سؤاله مرفوض', false, 'عدّى!'); }
    catch (e) { check('أ يجاوب على سؤاله مرفوض (OWN_QUESTION)', codeOf(e) === 'OWN_QUESTION', codeOf(e)); }

    try { await B.client.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(10) }); check('إجابة ١٠ كلمات مرفوضة', false, 'عدّت!'); }
    catch (e) { check('إجابة ١٠ كلمات مرفوضة (TOO_SHORT)', codeOf(e) === 'TOO_SHORT', codeOf(e)); }

    const r1 = await B.client.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(25) });
    check('أول إجابة نقاطها مضاعفة (١٠)', r1.points === 10 && r1.first === true, JSON.stringify(r1));
    check('ب رصيده ١٠ بعد أول إجابة', (await pts(B.client)) === 10, String(await pts(B.client)));

    try { await B.client.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(25) }); check('ب يجاوب تاني مرفوض', false, 'عدّى!'); }
    catch (e) { check('ب يجاوب تاني مرفوض (ALREADY_ANSWERED)', codeOf(e) === 'ALREADY_ANSWERED', codeOf(e)); }

    const aAfterInvite = await pts(aC);
    check('دعوة ناجحة: أ خد ١٠ نقاط من أول إجابة للمدعو ب', aAfterInvite === 10, String(aAfterInvite));

    const r2 = await C.client.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(25) });
    check('إجابة تانية مش مضاعفة (٥)', r2.points === 5 && r2.first === false, JSON.stringify(r2));

    const r3 = await D.client.rpc('cafe_qa_answer', { p_question: q.id, p_body: words(25) });
    check('تالت إجابة ٥', r3.points === 5, JSON.stringify(r3));
    const aAfterThree = await pts(aC);
    check('سؤال وصل ٣ إجابات: السائل خد ٥ (المجموع ١٥)', aAfterThree === 15, String(aAfterThree));

    const acc = await aC.rpc('cafe_qa_accept', { p_answer: r1.id });
    check('أفضل إجابة: ١٥ نقطة للمجيب', acc.points === 15, JSON.stringify(acc));
    check('ب رصيده ٢٥', (await pts(B.client)) === 25, String(await pts(B.client)));
    try { await aC.rpc('cafe_qa_accept', { p_answer: r2.id }); check('اختيار تاني مرفوض', false, 'عدّى!'); }
    catch (e) { check('اختيار إجابة تانية مرفوض (ALREADY_ACCEPTED)', codeOf(e) === 'ALREADY_ACCEPTED', codeOf(e)); }

    // تصحيح بمصدر: ب يسأل، أ يجاوب بمصدر، ب يقبل
    const q2 = await B.client.rpc('cafe_qa_ask', { p_text: 'سؤال اختبار تاني: إمتى اتبنت أول جامعة في القاهرة؟' });
    const r4 = await aC.rpc('cafe_qa_answer', { p_question: q2.id, p_body: words(28), p_source: 'https://www.britishmuseum.org/' });
    check('أول إجابة على سؤال ب: ١٠ لأ', r4.points === 10, JSON.stringify(r4));
    const acc2 = await B.client.rpc('cafe_qa_accept', { p_answer: r4.id });
    check('تصحيح بمصدر = أعلى نقاط (٣٠)', acc2.points === 30, JSON.stringify(acc2));
    const aFinal = await pts(aC);
    check('رصيد أ = ٥٥ (١٠ دعوة + ٥ ثلاثة إجابات + ١٠ إجابة + ٣٠ تصحيح)', aFinal === 55, String(aFinal));

    const list = await aC.rpc('cafe_qa_list', { p_limit: 30 });
    check('قائمة الأسئلة راجعة', Array.isArray(list) && list.length >= 2, 'عدد: ' + (list ? list.length : 'null'));
    const wk = await aC.rpc('cafe_qa_weekly');
    check('قراءة تحدي الأسبوع شغالة', !!wk && 'open' in wk, JSON.stringify(wk));
    try { await aC.rpc('cafe_qa_weekly_open', { p_text: 'سؤال أسبوعي تجريبي' }); check('فتح التحدي من غير رئيس مرفوض', false, 'عدّى!'); }
    catch (e) { check('فتح التحدي من غير رئيس مرفوض (CHAIR_ONLY)', codeOf(e) === 'CHAIR_ONLY', codeOf(e)); }

    fs.writeFileSync(STATE, JSON.stringify({ ...st, B: B.id, C: C.id, D: D.id, q: q.id, q2: q2.id }));
  }

  if (phase === 'c') {
    // بعد ما A يبقى رئيس مجلس في الاختبار: تحدي الأسبوع
    const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const login = async (email) => { const c = newClient(); const r = await c.signInWithPassword(email, 'TestPass123!'); if (!r) throw new Error('دخول فشل'); return c; };
    const aC = await login(st.A.email);
    const wk = await aC.rpc('cafe_qa_weekly_open', { p_text: 'تحدي الأسبوع التجريبي: ليه الشتاء بيجي في نفس الوقت كل سنة؟' });
    check('رئيس المجلس فتح تحدي الأسبوع', !!wk.id, JSON.stringify(wk));
    const bC = await login(`qa-b.${stamp}@${DOMAIN}`);
    const ans = await bC.rpc('cafe_qa_answer', { p_question: wk.id, p_body: words(26) });
    check('إجابة على تحدي الأسبوع اتقبلت', ans.points === 10, JSON.stringify(ans));
    const before = await pts(bC);
    const pick = await aC.rpc('cafe_qa_weekly_pick', { p_answer: ans.id });
    check('اختيار الفايز = ٥٠ نقطة', pick.points === 50, JSON.stringify(pick));
    check('رصيد الفايز زاد ٥٠', (await pts(bC)) === before + 50, `${before} → ${await pts(bC)}`);
    const after = await aC.rpc('cafe_qa_weekly');
    check('آخر فايز ظاهر في القراءة', !!(after.last && after.last.winner), JSON.stringify(after.last));
  }
} catch (e) {
  console.log('FAIL — الاستثناء:', e && e.message, e && e.code);
}
