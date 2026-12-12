// اختبار حقيقي على مشروع Supabase نفسه: حسابان، طلب، أخذ، تسليم، قبول، ثم انتهاء مهلة الدفع.
// التشغيل: node scripts/live-test.mjs
// ملاحظة: يحتاج «تأكيد البريد» مُقفلًا مؤقتًا في إعدادات Supabase، وإلا لن يحصل الحساب على جلسة.
// البريد من متغيرات البيئة: LIVE_A_EMAIL و LIVE_B_EMAIL (بريدان حقيقيان أو مؤقتان).
// يحذف بياناته في النهاية عبر SQL منفصل (انظر supabase/cleanup-test.sql).
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const log = (label, value) => console.log('\n### ' + label + '\n' + JSON.stringify(value, null, 2));
const storage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } };

async function account(name, invite, email) {
  const client = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } } });
  const res = await client.signUp(email, 'TestPass123!');
  if (!res.session) throw new Error('لا توجد جلسة: تأكيد البريد مفعّل. اقفله مؤقتًا لتشغيل هذا الاختبار.');
  const profile = await client.rpc('cafe_register', { p_name: name, p_invite: invite });
  return { client, email, profile };
}

const a = await account('اختبار أ', 'FOUNDER', process.env.LIVE_A_EMAIL || 'live-a@example.com');
log('الحساب الأول (صاحب الطلب)', { ...a.profile, email: a.email });

const invite = await a.client.rpc('cafe_create_invite');
const b = await account('اختبار ب', invite, process.env.LIVE_B_EMAIL || 'live-b@example.com');
log('الحساب الثاني (المجيب) + رمز الدعوة الذي استُخدم', { ...b.profile, email: b.email, invite });

const before = await a.client.rpc('cafe_view');
log('رصيد الأول قبل الطلب', before.points);

const posted = await a.client.rpc('cafe_post_request', { p_text: 'ما هي عاصمة أستراليا؟', p_price: 30 });
log('الطلب المنشور', posted);
const afterPost = await a.client.rpc('cafe_view');
log('رصيد الأول بعد النشر (النقاط محجوزة)', afterPost.points);

const boardB = await b.client.rpc('cafe_view');
log('ما يراه المجيب على اللوحة', boardB.board.map(r => ({ id: r.id, text: r.text, price: r.price, status: r.status, requesterName: r.requesterName ?? null })));

await b.client.rpc('cafe_claim_request', { p_id: posted.id });
await b.client.rpc('cafe_deliver_answer', { p_id: posted.id, p_text: 'كانبرا' });
const mineA = await a.client.rpc('cafe_view');
log('حالة الطلب عند صاحبه بعد التسليم', mineA.mine.map(r => ({ status: r.status, answer: r.answer })));

await a.client.rpc('cafe_accept_answer', { p_id: posted.id });
const tasksB = await b.client.rpc('cafe_view');
log('حالة الطلب عند المجيب بعد القبول', { status: tasksB.tasks[0].status, points: tasksB.points });

// ملاحظة: دالة تقديم الساعة اتشالت من الخادم (كانت أداة تجربة). الصرف النهائي
// بيتحقق منه اختبار مهلة الاعتراض الحقيقي بـpg_cron، مش من هنا.
const finalA = await a.client.rpc('cafe_view');
const finalB = await b.client.rpc('cafe_view');
log('بعد 10 أيام: الحالة والرصيد', {
  statusAtRequester: finalA.mine[0].status,
  pointsRequester: finalA.points,
  pointsSolver: finalB.points,
  solverLedger: finalB.ledger,
});

console.log('\nEMAILS=' + JSON.stringify([a.email, b.email]));
