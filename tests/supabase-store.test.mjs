// اختبارات طبقة البيانات الجديدة (SupabaseBackend) بخادم وهمي: تتأكد أن الواجهة
// تُترجم لنداءات صحيحة، وأن الأخطاء تصل عربية، وأن الجلسة تُحفظ وتُجدَّد.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseBackend, LocalBackend, createBackend } from '../src/store.js';
import { SupabaseClient, parseAuthRedirect, isEmail , cleanEmail } from '../src/supabase.js';
import { CafeError } from '../src/domain.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
const pgFail = (code, message) => ({ status: 400, body: { code: 'P0001', message, details: code, hint: null } });

// خادم وهمي: يحاكي Auth و RPC بما يكفي لاختبار الطبقة
class Fake {
  constructor() {
    this.users = new Map();          // email -> {id, password}
    this.profiles = new Map();       // id -> {id, name, role}
    this.invites = new Map([['FOUNDER', { code: 'FOUNDER', role: 'chair', used_by: null }]]);
    this.requests = [];
    this.ledger = [];
    this.calls = [];
    this.expired = new Set();
    this.confirm = false;   // true = تأكيد البريد مفعّل، فلا جلسة من التسجيل
    this.seq = 0;
    this.fetch = this.fetch.bind(this);
  }
  addInvite(code) { this.invites.set(code, { code, role: 'member', used_by: null }); }
  balance(id) { return this.ledger.reduce((t, e) => t + (e.to === id ? e.amount : 0) - (e.from === id ? e.amount : 0), 0); }
  newToken(id) { return `tok.${id}.${++this.seq}`; }
  uidFrom(headers) {
    const raw = String(headers.Authorization || '').replace('Bearer ', '');
    if (!raw || raw === 'ANON') return null;
    if (this.expired.has(raw)) return 'EXPIRED';
    const id = raw.split('.')[1];
    return this.profiles.has(id) || [...this.users.values()].some(u => u.id === id) ? id : null;
  }
  session(id) { const t = this.newToken(id); return { access_token: t, refresh_token: 'ref.' + id + '.' + this.seq, expires_in: 3600, user: { id } }; }
  view(r, uid) {
    return { id: r.id, text: r.text, price: r.price, status: r.status, createdAt: r.createdAt,
      deliveredAt: r.deliveredAt ?? null, acceptedAt: r.acceptedAt ?? null, rejectedAt: r.rejectedAt ?? null,
      mine: r.requester === uid, taken: r.solver === uid };
  }
  rpc(fn, args, uid) {
    const p = this.profiles.get(uid);
    const needUid = () => { if (!uid) throw pgFail('NO_SESSION', 'سجّل الدخول أولًا.'); };
    const need = () => { if (!p) throw pgFail('NO_SESSION', 'سجّل الدخول أولًا.'); };
    switch (fn) {
      case 'cafe_public_stats': return { members: this.profiles.size };
      case 'cafe_invite_status': {
        const inv = this.invites.get(String(args.p_code || '').toUpperCase());
        if (!inv) return { valid: false, reason: 'BAD_INVITE' };
        if (inv.used_by) return { valid: false, reason: 'INVITE_USED' };
        return { valid: true, role: inv.role };
      }
      case 'cafe_register': {
        needUid();
        const inv = this.invites.get(String(args.p_invite || '').toUpperCase());
        if (!inv) throw pgFail('BAD_INVITE', 'رابط الدعوة غير صالح.');
        if (inv.used_by) throw pgFail('INVITE_USED', 'رابط الدعوة استُخدم من قبل.');
        if ([...this.profiles.values()].some(x => x.name.toLowerCase() === String(args.p_name).toLowerCase())) throw pgFail('NAME_TAKEN', 'الاسم مستخدم.');
        this.profiles.set(uid, { id: uid, name: args.p_name, pseudonym: args.p_pseudonym || args.p_name, role: inv.role });
        inv.used_by = uid;
        // الأعضاء الجدد من صفر (قرار أحمد)
        return { id: uid, name: args.p_name, role: inv.role };
      }
      case 'cafe_view': {
        need();
        return { me: { id: uid, name: p.name, role: p.role }, points: this.balance(uid), memberCount: this.profiles.size,
          board: this.requests.filter(r => r.status === 'open' && r.requester !== uid).map(r => this.view(r, uid)),
          mine: this.requests.filter(r => r.requester === uid).map(r => this.view(r, uid)),
          tasks: this.requests.filter(r => r.solver === uid).map(r => this.view(r, uid)),
          disputes: [], invites: [], meetings: [], ledger: [] };
      }
      case 'cafe_post_request': {
        need();
        if (this.balance(uid) < args.p_price) throw pgFail('NO_POINTS', 'رصيدك لا يكفي لهذا السعر.');
        const r = { id: 'r' + (this.requests.length + 1), requester: uid, solver: null, text: args.p_text, price: args.p_price, status: 'open', createdAt: 1700000000000 };
        this.requests.push(r);
        this.ledger.push({ from: uid, to: 'escrow:' + r.id, amount: args.p_price, reason: 'hold' });
        return { id: r.id };
      }
      case 'cafe_claim_request': {
        need();
        const r = this.requests.find(x => x.id === args.p_id);
        if (!r || r.status !== 'open') throw pgFail('BAD_STATE', 'الطلب غير متاح.');
        if (r.requester === uid) throw pgFail('SELF_CLAIM', 'لا يمكنك أخذ طلبك أنت.');
        r.status = 'claimed'; r.solver = uid; return null;
      }
      case 'cafe_deliver_answer': {
        need();
        const r = this.requests.find(x => x.id === args.p_id);
        if (!r || r.solver !== uid || r.status !== 'claimed') throw pgFail('BAD_STATE', 'لا يمكنك تسليم إجابة لهذا الطلب.');
        r.status = 'delivered'; r.deliveredAt = 1700000000000; return null;
      }
      case 'cafe_accept_answer': {
        need();
        const r = this.requests.find(x => x.id === args.p_id);
        if (!r || r.requester !== uid || r.status !== 'delivered') throw pgFail('BAD_STATE', 'لا يمكنك قبول هذه الإجابة الآن.');
        r.status = 'accepted'; r.acceptedAt = 1700000000000; return null;
      }
      case 'cafe_create_invite': {
        need();
        if (p.role !== 'chair') throw pgFail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.');
        const code = 'NEW' + (this.invites.size + 10);
        this.invites.set(code, { code, role: 'member', used_by: null });
        return code;
      }
      case 'cafe_heartbeat': need(); return null;
      case 'cafe_presence_list': {
        need();
        return { mode: 'names', count: this.profiles.size,
          members: [...this.profiles.values()].map(p => ({ pseudonym: p.pseudonym, me: p.id === uid, chair: p.role === 'chair' })),
          me_pseudonym: p.pseudonym };
      }
      case 'cafe_advance_days': need(); return null;
      case 'cafe_reset_all': need(); return null;
      default: throw pgFail('RPC_ERROR', 'دالة غير معروفة: ' + fn);
    }
  }
  async fetch(url, init = {}) {
    const path = String(url).replace('https://x.supabase.co', '');
    const body = init.body ? JSON.parse(init.body) : {};
    this.calls.push([path, body]);
    if (path.startsWith('/auth/v1/signup')) {
      const known = this.users.get(body.email);
      if (known) return reply(200, { user: { id: known.id, email: body.email } }); // حساب موجود بدون جلسة
      const id = 'u' + (this.users.size + 1);
      this.users.set(body.email, { id, password: body.password });
      if (this.confirm) return reply(200, { user: { id, email: body.email } });
      return reply(200, this.session(id));
    }
    if (path.startsWith('/auth/v1/token?grant_type=password')) {
      const u = this.users.get(body.email);
      if (!u || u.password !== body.password) return reply(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
      return reply(200, this.session(u.id));
    }
    if (path.startsWith('/auth/v1/token?grant_type=refresh_token')) {
      const id = String(body.refresh_token || '').split('.')[1];
      if (!this.users.has(id) && !this.profiles.has(id)) return reply(400, { code: 'invalid_grant', message: 'Invalid Refresh Token' });
      return reply(200, this.session(id));
    }
    if (path.startsWith('/auth/v1/recover')) return reply(200, {});
    if (path.startsWith('/auth/v1/resend')) return reply(200, {});
    if (path === '/auth/v1/user') {
      const id = this.uidFrom(init.headers || {});
      if (!id) return reply(401, { code: 'no_session', message: 'no session' });
      const u = [...this.users.values()].find(x => x.id === id);
      if (u) u.password = body.password;
      return reply(200, { id });
    }
    if (path === '/auth/v1/logout') return reply(204);
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.slice('/rest/v1/rpc/'.length);
      const uid = this.uidFrom(init.headers || {});
      if (uid === 'EXPIRED') return reply(401, { code: 'PGRST301', message: 'JWT expired' });
      try { return reply(200, this.rpc(fn, body, uid)); }
      catch (e) { if (e && e.body) return reply(e.status, e.body); throw e; }
    }
    return reply(404, { message: 'not found: ' + path });
  }
}

function mk(fake, storage = mem()) {
  const client = new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'ANON', fetch: fake.fetch, storage, now: () => 1_700_000_000_000 });
  const b = new SupabaseBackend({ client, storage, autoPoll: false });
  return { b, client, storage };
}

test('التسجيل: يفحص الدعوة، ينشئ الحساب، يستهلك الدعوة، ويبدأ من صفر', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  assert.equal(b.me(), null);
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'aaaaaa' });
  assert.equal(b.me().name, 'أحمد');
  assert.equal(b.points(), 0);
  assert.equal(fake.invites.get('AAAAAA').used_by, b.userId);
  const order = fake.calls.map(c => c[0]);
  const at = p => order.findIndex(x => x.startsWith(p));
  assert.ok(at('/rest/v1/rpc/cafe_invite_status') < at('/auth/v1/signup'), 'الدعوة تُفحص قبل إنشاء الحساب');
  assert.ok(at('/auth/v1/signup') < at('/rest/v1/rpc/cafe_register'), 'التسجيل يأتي بعد إنشاء حساب الدخول');
});

test('الدعوة المستخدمة لا تُنشئ حسابًا جديدًا', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const first = mk(fake); await first.b.ready;
  await first.b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  const second = mk(fake); await second.b.ready;
  await assert.rejects(() => second.b.signUp({ name: 'سارة', pseudonym: 'سارة', email: 'sara@test.com', password: 'secret456', inviteCode: 'AAAAAA' }),
    e => e instanceof CafeError && e.code === 'INVITE_USED');
  assert.equal(fake.users.size, 1, 'لم يُنشأ حساب دخول ثانٍ');
});

test('كلمة مرور خطأ ترجع رسالة عربية واضحة', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await b.signOut();
  await assert.rejects(() => b.signIn({ email: 'ahmed@test.com', password: 'خطأ' }),
    e => e.code === 'BAD_LOGIN' && /كلمة المرور/.test(e.message));
});

test('الجلسة تُحفظ وتُستعاد بعد إعادة تحميل الصفحة', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const storage = mem();
  const one = mk(fake, storage); await one.b.ready;
  await one.b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  const two = mk(fake, storage); await two.b.ready;
  assert.equal(two.b.me().name, 'أحمد');
  assert.equal(two.b.points(), 0);
});

test('دورة كاملة عبر الطبقة: طلب، أخذ، تسليم، قبول — والحالة تتغير في الخادم', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA'); fake.addInvite('BBBBBB');
  const a = mk(fake); const b = mk(fake);
  await a.b.ready; await b.b.ready;
  await a.b.signUp({ name: 'سائل', pseudonym: 'سائل', email: 'asker@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await b.b.signUp({ name: 'مجيب', pseudonym: 'مجيب', email: 'solver@test.com', password: 'secret456', inviteCode: 'BBBBBB' });

  // الأعضاء الجدد بيبدأوا من صفر، فبنحط للسائل رصيد في الدفتر عشان يطلب
  fake.ledger.push({ from: 'mint', to: a.b.userId, amount: 100, reason: 'grant' });
  await a.b.act('postRequest', { text: 'ما عاصمة أستراليا؟', price: 30 });
  assert.equal(a.b.points(), 70);
  const call = fake.calls.filter(c => c[0] === '/rest/v1/rpc/cafe_post_request').pop();
  assert.deepEqual(call[1], { p_text: 'ما عاصمة أستراليا؟', p_price: 30 });

  await b.b.refresh();
  const [open] = b.b.view().board;
  assert.equal(open.text, 'ما عاصمة أستراليا؟');
  await b.b.act('claimRequest', { id: open.id });
  await b.b.act('deliverAnswer', { id: open.id, text: 'كانبرا' });
  await a.b.refresh();
  assert.equal(a.b.view().mine[0].status, 'delivered');
  await a.b.act('acceptAnswer', { id: open.id });
  assert.equal(fake.requests[0].status, 'accepted');
  await b.b.refresh(); // الطرف الآخر يرى التحديث عند أول تحديث للشاشة
  assert.equal(b.b.view().tasks[0].status, 'accepted');
});

test('أخطاء القاعدة تصل كـ CafeError بالرمز والرسالة العربية', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await assert.rejects(() => b.act('postRequest', { text: 'طلب غالي جدًا', price: 500 }),
    e => e instanceof CafeError && e.code === 'NO_POINTS' && /رصيدك/.test(e.message));
});

test('توكن منتهي: تُجدَّد الجلسة ويُعاد النداء مرة واحدة', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b, client } = mk(fake); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  fake.expired.add(client.session.access_token);
  const before = fake.calls.filter(c => c[0] === '/rest/v1/rpc/cafe_view').length;
  await b.refresh();
  const after = fake.calls.filter(c => c[0] === '/rest/v1/rpc/cafe_view').length;
  assert.ok(fake.calls.some(c => String(c[0]).includes('grant_type=refresh_token')), 'طلب تجديد التوكن');
  assert.equal(after, before + 2, 'نداء فاشل ثم ناجح بعد التجديد');
  assert.equal(b.me().name, 'أحمد');
});

test('الخروج يمسح الجلسة والمستخدم', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const storage = mem();
  const { b } = mk(fake, storage); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await b.signOut();
  assert.equal(b.me(), null);
  assert.equal(b.points(), 0);
  assert.equal(storage.getItem('info_cafe_session_v1'), null);
});

test('رئيس المجلس فقط ينشئ دعوة (القاعدة في الخادم تُبلَّغ كما هي)', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await assert.rejects(() => b.newInviteCode(), e => e.code === 'NOT_CHAIR');
});

test('روابط البريد: قراءة الجلسة من الهاش والأخطاء', () => {
  const ok = parseAuthRedirect('https://x.github.io/info-cafe/#access_token=abc&refresh_token=def&expires_in=3600&type=recovery');
  assert.equal(ok.hasParams, true);
  assert.equal(ok.type, 'recovery');
  assert.equal(ok.access_token, 'abc');
  const bad = parseAuthRedirect('https://x.github.io/info-cafe/#error=access_denied&error_code=otp_expired');
  assert.equal(bad.error_code, 'otp_expired');
  assert.equal(bad.access_token, null);
  assert.equal(parseAuthRedirect('https://x.github.io/info-cafe/').hasParams, false);
});

test('البريد الصالح والغير صالح', () => {
  assert.ok(isEmail('ahmed.gamal@gmail.com'));
  assert.ok(!isEmail('ahmed@gmail'));
  assert.ok(!isEmail(''));
  assert.ok(!isEmail('ahmed@@gmail.com'));
  // اللصق من الموبايل بيجيب مسافات ومحارف اتجاه مخفية — بتتنضف قبل التحقق
  assert.equal(cleanEmail('  Ahmed.Gamal@gmail.com  '), 'ahmed.gamal@gmail.com');
  assert.equal(cleanEmail('ahmed.gamal@gmail.com\u200F'), 'ahmed.gamal@gmail.com');
  assert.equal(cleanEmail('ahmed.\u202Bgamal@gmail.com'), 'ahmed.gamal@gmail.com');
  assert.equal(cleanEmail('ah med@gmail.com'), 'ahmed@gmail.com');
  assert.ok(isEmail('ahmed.gamal@gmail.com\u200F'));
  assert.ok(isEmail(' ahmed.gamal@gmail.com '));
});

test('استعادة كلمة المرور: تطلب اللينك بالبريد وترجع لعنوان الموقع', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  await b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await b.signOut();
  await b.requestPasswordReset('ahmed@test.com');
  const call = fake.calls.filter(c => c[0].startsWith('/auth/v1/recover')).pop();
  assert.ok(call, 'طلب لينك الاستعادة');
  assert.equal(call[1].email, 'ahmed@test.com');
  assert.match(call[0], /redirect_to=/);
  await assert.rejects(() => b.requestPasswordReset('مش بريد'), e => e.code === 'BAD_EMAIL');
});

test('فتح لينك الاستعادة يضع كلمة مرور جديدة ويدخل المقهى', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const storage = mem();
  const one = mk(fake, storage); await one.b.ready;
  await one.b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  const uid = one.b.userId;
  await one.b.signOut();
  // المستخدم فتح لينك الاستعادة: الجلسة وصلت في الهاش
  const token = fake.newToken(uid);
  const two = new SupabaseBackend({ client: new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'ANON', fetch: fake.fetch, storage, now: () => 1_700_000_000_000 }),
    storage, autoPoll: false, href: 'https://x.github.io/info-cafe/#access_token=' + token + '&refresh_token=ref.' + uid + '.9&type=recovery' });
  await two.ready;
  assert.equal(two.recovery, true);
  assert.equal(two.me(), null, 'شاشة كلمة المرور قبل أي شيء');
  await two.setNewPassword('newsecret1');
  assert.equal(two.recovery, false);
  assert.equal(two.me().name, 'أحمد');
  assert.ok(fake.calls.some(c => c[0] === '/auth/v1/user'), 'نداء تحديث كلمة المرور');
});

test('التسجيل مع تأكيد البريد: يحتفظ بالاسم والدعوة ويكمل بعد فتح اللينك', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  fake.confirm = true;   // الخادم لا يرجع جلسة حتى يُأكَّد البريد
  const storage = mem();
  const one = mk(fake, storage); await one.b.ready;
  const r = await one.b.signUp({ name: 'أحمد', pseudonym: 'أحمد', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  assert.equal(r.pending, true);
  assert.equal(one.b.me(), null);
  assert.ok(storage.getItem('info_cafe_pending_v1'), 'الاسم والدعوة محفوظان');
  const uid = fake.users.get('ahmed@test.com').id;
  const token = fake.newToken(uid);
  const two = new SupabaseBackend({ client: new SupabaseClient({ url: 'https://x.supabase.co', anonKey: 'ANON', fetch: fake.fetch, storage, now: () => 1_700_000_000_000 }),
    storage, autoPoll: false, href: 'https://x.github.io/info-cafe/#access_token=' + token + '&refresh_token=ref.' + uid + '.8&type=signup' });
  await two.ready;
  assert.equal(two.me().name, 'أحمد');
  assert.equal(two.points(), 0);
  assert.equal(fake.invites.get('AAAAAA').used_by, uid);
  assert.equal(storage.getItem('info_cafe_pending_v1'), null, 'مسحنا المعلّق بعد النجاح');
});

test('الاسم المستعار: يُحفظ في الملف ويظهر في قائمة الحضور، والاسم الحقيقي لا يظهر فيها', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA'); fake.addInvite('BBBBBB');
  const a = mk(fake); const b = mk(fake);
  await a.b.ready; await b.b.ready;
  await a.b.signUp({ name: 'أحمد جمال', pseudonym: 'ابن النيل', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' });
  await b.b.signUp({ name: 'سارة علي', pseudonym: 'نجمة', email: 'sara@test.com', password: 'secret456', inviteCode: 'BBBBBB' });
  assert.equal(fake.calls.filter(c => c[0] === '/rest/v1/rpc/cafe_register').pop()[1].p_pseudonym, 'نجمة');
  await a.b.refresh();
  const pr = a.b.presence();
  assert.equal(pr.count, 2);
  assert.deepEqual(pr.members.map(m => m.pseudonym).sort(), ['ابن النيل', 'نجمة'].sort());
  assert.ok(!JSON.stringify(pr).includes('أحمد جمال'), 'الاسم الحقيقي لا يظهر في الحضور');
  assert.equal(a.b.me().pseudonym, 'ابن النيل', 'واجهة المستخدم تعرض الاسم المستعار');
});

test('اسم مستعار قصير أو ناقص يُرفض', async () => {
  const fake = new Fake(); fake.addInvite('AAAAAA');
  const { b } = mk(fake); await b.ready;
  await assert.rejects(() => b.signUp({ name: 'أحمد', pseudonym: 'x', email: 'ahmed@test.com', password: 'secret123', inviteCode: 'AAAAAA' }),
    e => e.code === 'BAD_ALIAS');
});

test('بدون إعدادات، تُستخدم النسخة المحلية', () => {
  assert.ok(createBackend(null, { url: '', anonKey: '' }) instanceof LocalBackend);
});
