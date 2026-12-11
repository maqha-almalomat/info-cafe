// اختبار حقيقي للدردشة الخاصة (المرحلة 1) على الخادم نفسه.
// التشغيل: node scripts/live-test-chat.mjs
// يحتاج: «تأكيد البريد» مقفولًا (وإلا لا توجد جلسة)، ودعوة رئيس مجلس مؤقتة باسم CHAIRTEST1.
// ينشئ أربعة حسابات اختبار ويطبع ما يلزم حذفه في النهاية (انظر supabase/cleanup-test.sql).
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const stamp = Date.now().toString(36);
const DOMAIN = process.env.LIVE_EMAIL_DOMAIN || 'info-cafe-test.invalid';
const out = [];
const check = (label, ok, extra = '') => { out.push({ label, ok: !!ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`); };
const errCode = e => (e && e.code) || 'NO_CODE';
const payloads = [];
const note = p => { payloads.push(JSON.stringify(p)); return p; };

async function account({ name, alias, invite, tag }) {
  const client = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
  const email = `${tag}.${stamp}@${DOMAIN}`;
  const res = await client.signUp(email, 'TestPass123!');
  if (!res.session) throw new Error('لا توجد جلسة من التسجيل: تأكيد البريد مفعّل؟');
  const profile = await client.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  return { client, email, profile, tag };
}

try {
  // 1) رئيس مجلس مؤقت + دعوات
  const chair = await account({ name: 'دردشة رئيس', alias: 'رئيس تجربة', invite: 'CHAIRTEST1', tag: 'chat-chair' });
  check('تسجيل رئيس المجلس المؤقت', chair.profile.role === 'chair', chair.profile.role);
  const invA = await chair.client.rpc('cafe_create_invite');
  const invB = await chair.client.rpc('cafe_create_invite');
  const invD = await chair.client.rpc('cafe_create_invite');

  const a = await account({ name: 'دردشة صاحب الطلب', alias: 'نجمة', invite: invA, tag: 'chat-a' });
  const b = await account({ name: 'دردشة المجيب', alias: 'قمر', invite: invB, tag: 'chat-b' });
  const d = await account({ name: 'دردشة غريب', alias: 'غريب', invite: invD, tag: 'chat-d' });

  // 2) طلب + أخذ
  const posted = await a.client.rpc('cafe_post_request', { p_text: 'أنا محتاج أعرف الفرق بين الاثنين بالظبط، ممكن توضّح؟', p_price: 20 });
  let closedErr = null;
  try { await a.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'قبل ما حد ياخد الطلب' }); } catch (e) { closedErr = e; }
  check('الدردشة مقفولة قبل ما حد ياخد الطلب', errCode(closedErr) === 'CHAT_CLOSED', errCode(closedErr));

  await b.client.rpc('cafe_claim_request', { p_id: posted.id });

  // 3) رسائل من الطرفين
  const m1 = await a.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'السؤال بيخص الحالة التانية، ممكن أوضّح؟' });
  const m2 = await b.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'أيوه قول، أنا فاهم قصتك.' });
  check('الطرفان بعتوا رسائل', m1 && m1.id && m2 && m2.id, `${m1.id}/${m2.id}`);

  const listA = note(await a.client.rpc('cafe_chat_list', { p_id: posted.id, p_after: 0 }));
  const listB = note(await b.client.rpc('cafe_chat_list', { p_id: posted.id, p_after: 0 }));
  check('صاحب الطلب يشوف الرسالتين', listA.messages.length === 2, listA.messages.length);
  check('المجيب يشوف الرسالتين', listB.messages.length === 2, listB.messages.length);
  check('الاسم المستعار للطرف التاني يظهر', listA.other === 'قمر' && listB.other === 'نجمة', `${listA.other}/${listB.other}`);
  check('رسالة الآخر مش «mine» عند صاحب الطلب', listA.messages[1].mine === false && listA.messages[0].mine === true);

  // 4) رئيس المجلس يقرأ
  const listC = note(await chair.client.rpc('cafe_chat_list', { p_id: posted.id, p_after: 0 }));
  check('رئيس المجلس يقرأ الدردشة', listC.messages.length === 2 && listC.chairView === true, JSON.stringify({ n: listC.messages.length, chairView: listC.chairView }));

  // 5) عضو غير طرف لا يقرأ ولا يكتب
  let dRead = null, dWrite = null;
  try { await d.client.rpc('cafe_chat_list', { p_id: posted.id, p_after: 0 }); } catch (e) { dRead = e; }
  try { await d.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'أنا مش طرف' }); } catch (e) { dWrite = e; }
  check('عضو غير طرف لا يقرأ الدردشة', errCode(dRead) === 'FORBIDDEN', errCode(dRead));
  check('عضو غير طرف لا يكتب في الدردشة', errCode(dWrite) === 'FORBIDDEN', errCode(dWrite));

  // 6) حساب بلا ملف (بريد فقط، بلا دعوة) لا يقرأ ولا يكتب
  const ghostClient = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
  const ghost = await ghostClient.signUp(`chat-ghost.${stamp}@${DOMAIN}`, 'TestPass123!');
  let gRead = null, gWrite = null;
  try { await ghostClient.rpc('cafe_chat_list', { p_id: posted.id, p_after: 0 }); } catch (e) { gRead = e; }
  try { await ghostClient.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'بلا ملف' }); } catch (e) { gWrite = e; }
  check('حساب بلا ملف لا يقرأ الدردشة', !!gRead, errCode(gRead));
  check('حساب بلا ملف لا يكتب في الدردشة', !!gWrite, errCode(gWrite));
  const ghostSum = await ghostClient.rpc('cafe_chat_summary');
  check('ملخص حساب بلا ملف فاضي', ghostSum.unread === 0 && ghostSum.threads.length === 0, JSON.stringify(ghostSum));

  // 7) حدود الطول والسرعة
  let longErr = null;
  try { await b.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'ط'.repeat(401) }); } catch (e) { longErr = e; }
  check('رسالة أطول من 400 حرف مرفوضة', errCode(longErr) === 'BAD_TEXT', errCode(longErr));
  let rateErr = null;
  for (let i = 0; i < 20; i++) {
    try { await b.client.rpc('cafe_chat_send', { p_id: posted.id, p_text: 'رسالة سريعة ' + i }); } catch (e) { rateErr = e; break; }
  }
  check('حد السرعة (20 رسالة في 10 دقائق) شغّال', errCode(rateErr) === 'RATE_LIMIT', errCode(rateErr));

  // 8) ملخص المحادثات وعدّاد الجديد
  const sumB = note(await b.client.rpc('cafe_chat_summary'));
  check('ملخص المحادثات فيه الطلب', sumB.threads.some(t => t.requestId === posted.id), JSON.stringify(sumB.threads.map(t => t.requestId)));

  // 9) الاسم الحقيقي لا يظهر في أي رد
  const names = ['دردشة صاحب الطلب', 'دردشة المجيب', 'دردشة غريب', 'دردشة رئيس'];
  const leak = payloads.find(p => names.some(n => p.includes(n)));
  check('الاسم الحقيقي لا يظهر في أي رد', !leak, leak ? leak.slice(0, 160) : '');

  const failed = out.filter(o => !o.ok);
  console.log('\nSUMMARY ' + JSON.stringify({ pass: out.length - failed.length, fail: failed.length, failed }));
  console.log('CLEANUP ' + JSON.stringify({ names: ['دردشة رئيس', 'دردشة صاحب الطلب', 'دردشة المجيب', 'دردشة غريب'], emails: [chair.email, a.email, b.email, d.email, `chat-ghost.${stamp}@${DOMAIN}`] }));
  if (failed.length) process.exitCode = 1;
} catch (e) {
  console.log('ERROR ' + (e && (e.stack || e.message)));
  process.exitCode = 1;
}
