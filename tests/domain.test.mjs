import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/domain.js';

const T0 = 1_700_000_000_000, DAY = D.DAY;
function world() {
  const s = D.initState();
  const chair = D.registerUser(s, { name: 'الرئيس', inviteCode: D.BOOTSTRAP_CODE }, T0);
  D.createInvite(s, chair.id, { code: 'AAAAAA' }, T0); D.createInvite(s, chair.id, { code: 'BBBBBB' }, T0);
  const a = D.registerUser(s, { name: 'سائل', inviteCode: 'AAAAAA' }, T0);
  const b = D.registerUser(s, { name: 'مجيب', inviteCode: 'BBBBBB' }, T0);
  // الأعضاء الجدد بيبدأوا من صفر (قرار أحمد)، فالتجربة هنا بتمنحهم نقاط كأنهم حلّوا مهام
  grant(s, a.id, 100); grant(s, b.id, 100);
  return { s, chair, a, b };
}
const conserved = s => assert.equal(D.holdingsTotal(s), D.mintedTotal(s));
// منح نقاط تجريبي (زي مستحقات مهام سابقة)
const grant = (s, uid, n) => s.ledger.push({ id: 'g' + (++s.seq), from: 'mint', to: uid, amount: n, reason: 'grant', requestId: null, at: T0 });
const code = fn => { try { fn(); } catch (e) { return e.code; } return null; };

test('الدعوة تُستخدم مرة واحدة والأول رئيس مجلس', () => {
  const { s, chair } = world();
  assert.equal(chair.role, 'chair');
  assert.equal(code(() => D.registerUser(s, { name: 'ثالث', inviteCode: 'AAAAAA' }, T0)), 'INVITE_USED');
  assert.equal(code(() => D.registerUser(s, { name: 'ثالث', inviteCode: 'ZZZZZZ' }, T0)), 'BAD_INVITE');
  conserved(s);
});
test('العضو العادي لا ينشئ دعوات', () => {
  const { s, a } = world();
  assert.equal(code(() => D.createInvite(s, a.id, { code: 'CCCCCC' }, T0)), 'NOT_CHAIR');
});
test('نشر الطلب يحجز النقاط ويرفض الرصيد غير الكافي', () => {
  const { s, a } = world();
  const r = D.postRequest(s, a.id, { text: 'ما هي عاصمة أستراليا؟', price: 30 }, T0);
  assert.equal(D.balance(s, a.id), 70); assert.equal(D.balance(s, `escrow:${r.id}`), 30);
  assert.equal(code(() => D.postRequest(s, a.id, { text: 'سؤال آخر طويل', price: 71 }, T0)), 'NO_POINTS');
  assert.equal(code(() => D.postRequest(s, a.id, { text: 'سؤال آخر طويل', price: 0 }, T0)), 'BAD_PRICE');
  conserved(s);
});
test('الإلغاء يرجع النقاط، ولا إلغاء بعد الأخذ', () => {
  const { s, a, b } = world();
  const r1 = D.postRequest(s, a.id, { text: 'طلب للإلغاء', price: 10 }, T0);
  D.cancelRequest(s, a.id, { id: r1.id }, T0); assert.equal(D.balance(s, a.id), 100);
  const r2 = D.postRequest(s, a.id, { text: 'طلب مأخوذ', price: 10 }, T0);
  D.claimRequest(s, b.id, { id: r2.id }, T0);
  assert.equal(code(() => D.cancelRequest(s, a.id, { id: r2.id }, T0)), 'BAD_STATE');
  conserved(s);
});
test('لا أخذ لطلبك، ولا تسليم من غير الآخذ', () => {
  const { s, a, b, chair } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال للاختبار', price: 10 }, T0);
  assert.equal(code(() => D.claimRequest(s, a.id, { id: r.id }, T0)), 'SELF_CLAIM');
  D.claimRequest(s, b.id, { id: r.id }, T0);
  assert.equal(code(() => D.claimRequest(s, chair.id, { id: r.id }, T0)), 'BAD_STATE');
  assert.equal(code(() => D.deliverAnswer(s, chair.id, { id: r.id, text: 'جواب' }, T0)), 'BAD_STATE');
});
test('المسار السعيد: قبول ثم 10 أيام ثم دفع بعد خصم نسبة الموقع', () => {
  const { s, a, b } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال المسار السعيد', price: 50 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'الإجابة' }, T0 + 1);
  D.acceptAnswer(s, a.id, { id: r.id }, T0 + 2);
  assert.equal(D.balance(s, b.id), 100, 'لا دفع قبل انتهاء المهلة');
  D.tick(s, T0 + 2 + 9 * DAY); assert.equal(r.status, 'accepted');
  D.tick(s, T0 + 2 + 10 * DAY); assert.equal(r.status, 'final');
  assert.equal(D.balance(s, b.id), 100 + 45); assert.equal(D.balance(s, 'site'), 5); assert.equal(D.balance(s, a.id), 50);
  conserved(s);
});
test('الإبلاغ بأن الإجابة غلط داخل المهلة يفتح نزاعًا ويجمّد النقاط، وبعد المهلة مرفوض', () => {
  const { s, a, b } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال النزاع الأول', price: 40 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'خطأ' }, T0);
  D.acceptAnswer(s, a.id, { id: r.id }, T0);
  D.reportWrong(s, a.id, { id: r.id, reason: 'الإجابة خاطئة' }, T0 + 5 * DAY);
  D.tick(s, T0 + 30 * DAY); assert.equal(r.status, 'disputed'); assert.equal(D.balance(s, `escrow:${r.id}`), 40);
  const r2 = D.postRequest(s, a.id, { text: 'سؤال متأخر', price: 10 }, T0);
  D.claimRequest(s, b.id, { id: r2.id }, T0); D.deliverAnswer(s, b.id, { id: r2.id, text: 'ج' + 'و' }, T0); D.acceptAnswer(s, a.id, { id: r2.id }, T0);
  assert.equal(code(() => D.reportWrong(s, a.id, { id: r2.id, reason: 'متأخر' }, T0 + 10 * DAY)), 'WINDOW_CLOSED');
});
test('انتهاء مهلة القرار يقبل الإجابة تلقائيًا', () => {
  const { s, a, b } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال الصمت', price: 10 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'إجابة' }, T0);
  D.tick(s, T0 + 3 * DAY); assert.equal(r.status, 'accepted'); assert.equal(r.acceptedAt, T0 + 3 * DAY);
});
test('الرفض يحتاج سببًا؛ بلا اعتراض يُعاد فتح الطلب ويُحسب الرفض في الإحصاء', () => {
  const { s, a, b } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال الرفض', price: 10 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'إجابة' }, T0);
  assert.equal(code(() => D.rejectAnswer(s, a.id, { id: r.id, reason: '' }, T0)), 'BAD_TEXT');
  D.rejectAnswer(s, a.id, { id: r.id, reason: 'غير دقيقة' }, T0);
  assert.equal(s.users[a.id].stats.rejectionsMade, 1);
  D.tick(s, T0 + 3 * DAY); assert.equal(r.status, 'open'); assert.equal(r.claimedBy, null);
  conserved(s);
});
test('اعتراض الآخذ على الرفض ثم اجتماع ثم حكم بالتقسيم', () => {
  const { s, a, b, chair } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال التقسيم', price: 41 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'إجابة' }, T0);
  D.rejectAnswer(s, a.id, { id: r.id, reason: 'ناقصة' }, T0);
  D.objectToRejection(s, b.id, { id: r.id, reason: 'كاملة' }, T0);
  assert.equal(code(() => D.scheduleMeeting(s, a.id, { id: r.id, at: T0 + DAY }, T0)), 'NOT_CHAIR');
  const m = D.scheduleMeeting(s, chair.id, { id: r.id, at: T0 + DAY }, T0);
  assert.equal(m.requesterId, a.id); assert.equal(m.solverId, b.id);
  assert.equal(code(() => D.ruleDispute(s, chair.id, { id: r.id, outcome: 'split', solverShare: 41 }, T0)), 'BAD_SHARE');
  const res = D.ruleDispute(s, chair.id, { id: r.id, outcome: 'split', solverShare: 20 }, T0 + DAY);
  assert.deepEqual([res.net, res.fee, res.back], [18, 2, 21]);
  assert.equal(r.status, 'resolved'); conserved(s);
});
test('حكم لصالح السائل يرجّع كل النقاط بلا خصم', () => {
  const { s, a, b, chair } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال الاسترداد', price: 30 }, T0);
  D.claimRequest(s, b.id, { id: r.id }, T0); D.deliverAnswer(s, b.id, { id: r.id, text: 'إجابة' }, T0);
  D.acceptAnswer(s, a.id, { id: r.id }, T0); D.reportWrong(s, a.id, { id: r.id, reason: 'خطأ' }, T0);
  D.ruleDispute(s, chair.id, { id: r.id, outcome: 'requester' }, T0);
  assert.equal(D.balance(s, a.id), 100); assert.equal(D.balance(s, b.id), 100); assert.equal(D.balance(s, 'site'), 0); conserved(s);
});
test('الهويات مخفية عن الطرفين وظاهرة للرئيس، واللوحة لا تعرض طلباتك', () => {
  const { s, a, b, chair } = world();
  const r = D.postRequest(s, a.id, { text: 'سؤال الخصوصية', price: 10 }, T0);
  assert.equal(D.board(s, a.id).length, 0); assert.equal(D.board(s, b.id).length, 1);
  assert.equal(D.board(s, b.id)[0].requesterName, undefined);
  D.claimRequest(s, b.id, { id: r.id }, T0);
  assert.equal(D.viewRequest(s, r, a.id).solverName, undefined);
  assert.equal(D.viewRequest(s, r, chair.id).solverName, 'مجيب');
  assert.equal(code(() => D.disputes(s, a.id)), 'NOT_CHAIR');
});
