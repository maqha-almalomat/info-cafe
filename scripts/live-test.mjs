// اختبار حقيقي على مشروع Supabase نفسه: حسابان، طلب، أخذ، تسليم، قبول، ثم انتهاء مهلة الدفع.
// التشغيل: node scripts/live-test.mjs
// يحذف بياناته في النهاية عبر SQL منفصل (انظر supabase/cleanup-test.sql).
import { SupabaseClient, emailForName } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_EMAIL_DOMAIN } from '../src/config.js';

const log = (label, value) => console.log('\n### ' + label + '\n' + JSON.stringify(value, null, 2));
const storage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } };

async function account(name, invite) {
  const client = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, v); }, removeItem(k) { this._m.delete(k); } } });
  const email = await emailForName(name, AUTH_EMAIL_DOMAIN);
  await client.signUp(email, 'TestPass123!');
  const profile = await client.rpc('cafe_register', { p_name: name, p_invite: invite });
  return { client, email, profile };
}

const a = await account('اختبار أ', 'FOUNDER');
log('الحساب الأول (صاحب الطلب)', { ...a.profile, email: a.email });

const invite = await a.client.rpc('cafe_create_invite');
const b = await account('اختبار ب', invite);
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

// تقديم الساعة 10 أيام (رئيس المجلس) لتنتهي مهلة الاعتراض ويُصرف المبلغ
await a.client.rpc('cafe_advance_days', { p_days: 10 });
const finalA = await a.client.rpc('cafe_view');
const finalB = await b.client.rpc('cafe_view');
log('بعد 10 أيام: الحالة والرصيد', {
  statusAtRequester: finalA.mine[0].status,
  pointsRequester: finalA.points,
  pointsSolver: finalB.points,
  solverLedger: finalB.ledger,
});

console.log('\nEMAILS=' + JSON.stringify([a.email, b.email]));
