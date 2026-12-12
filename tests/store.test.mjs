import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalBackend } from '../src/store.js';
import { BOOTSTRAP_CODE, transfer } from '../src/domain.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('تدفق كامل عبر LocalBackend: دعوة، حسابان، طلب، تسليم، قبول، 10 أيام، دفع', async () => {
  const st = mem(); const b = new LocalBackend(st);
  await b.signUp({ name: 'الرئيس', password: 'secret123', inviteCode: BOOTSTRAP_CODE });
  assert.ok(b.isChair()); const code = b.newInviteCode(); const code2 = b.newInviteCode(); b.signOut();
  await b.signUp({ name: 'سائل', password: 'secret456', inviteCode: code });
  // الأعضاء الجدد بيبدأوا من صفر (قرار أحمد)، فبنحط للسائل رصيد في الدفتر عشان يطلب
  transfer(b.state, 'mint', b.userId, 100, 'grant', null, Date.now());
  b.act('postRequest', { text: 'ما هو أفضل وقت لزيارة اليابان؟', price: 20 }); assert.equal(b.points(), 80); b.signOut();
  await b.signUp({ name: 'مجيب', password: 'secret789', inviteCode: code2 });
  const [r] = b.view().board; b.act('claimRequest', { id: r.id }); b.act('deliverAnswer', { id: r.id, text: 'الربيع والخريف' }); b.signOut();
  await b.signIn({ name: 'سائل', password: 'secret456' }); b.act('acceptAnswer', { id: r.id });
  b.advanceDays(10); b.signOut();
  await b.signIn({ name: 'مجيب', password: 'secret789' }); assert.equal(b.points(), 20);
  // استمرار الجلسة بعد إعادة التحميل
  const b2 = new LocalBackend(st); assert.equal(b2.me().name, 'مجيب');
});
test('تسجيل دخول خاطئ ودعوة مستخدمة وكلمة مرور قصيرة', async () => {
  const b = new LocalBackend(mem());
  await assert.rejects(() => b.signUp({ name: 'أحمد', password: '123', inviteCode: BOOTSTRAP_CODE }), { code: 'WEAK_PASSWORD' });
  await b.signUp({ name: 'أحمد', password: 'pass1234', inviteCode: BOOTSTRAP_CODE }); b.signOut();
  await assert.rejects(() => b.signIn({ name: 'أحمد', password: 'خطأ' }), { code: 'BAD_LOGIN' });
  await assert.rejects(() => b.signUp({ name: 'آخر', password: 'pass1234', inviteCode: BOOTSTRAP_CODE }), { code: 'INVITE_USED' });
});
