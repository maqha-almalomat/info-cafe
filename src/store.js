// طبقة البيانات.
// LocalBackend = نسخة تجريبية على متصفح واحد (localStorage) — تبقى للاختبارات وللتشغيل بدون إنترنت.
// SupabaseBackend = النسخة الحقيقية: حسابات ونقاط وطلبات مشتركة بين كل الأجهزة، والقواعد نفسها محفوظة داخل قاعدة البيانات.
// الواجهة (ui.js) تتعامل مع نفس الدوال في الحالتين.
import * as D from './domain.js';
import { SupabaseClient, parseAuthRedirect, isEmail, cleanEmail } from './supabase.js';

// سياسة كلمة المرور (نفس قاعدة الخادم cafe_password_ok)
export const strongPassword = v => typeof v === 'string' && v.length >= 8 && /[A-Za-z]/.test(v) && /[0-9]/.test(v);
const PASSWORD_MSG = 'كلمة المرور لازم 8 أحرف على الأقل، وفيها حرف ورقم على الأقل.';

import { SUPABASE_URL, SUPABASE_ANON_KEY, SITE_URL } from './config.js';

const KEY = 'info_cafe_demo_v1';
const PENDING_KEY = 'info_cafe_pending_v1';
const enc = new TextEncoder();
async function hash(salt, pw) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(salt + ':' + pw));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const rand = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

export class LocalBackend {
  constructor(storage = null) {
    this.storage = storage; this.listeners = new Set(); this.persistent = !!storage;
    let saved = null; try { saved = storage && JSON.parse(storage.getItem(KEY)); } catch { saved = null; }
    this.data = saved && saved.state ? saved : { state: D.initState(), auth: {}, session: null, offset: 0 };
    this.userId = this.data.session;
    if (this.userId && !this.data.state.users[this.userId]) this.userId = this.data.session = null;
    this.now = () => Date.now() + this.data.offset;
    this._tick();
  }
  kind() { return 'تجريبي محلي'; }
  authKind() { return 'name'; }
  presence() {
    const me = this.me();
    if (!me) return { mode: 'names', count: 0, members: [], me_pseudonym: null };
    const alias = me.pseudonym || me.name;
    return { mode: 'names', count: 1, members: [{ pseudonym: alias, me: true, chair: me.role === 'chair' }], me_pseudonym: alias };
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const f of this.listeners) f(); }
  _save() { try { this.storage?.setItem(KEY, JSON.stringify(this.data)); } catch { this.persistent = false; } }
  _tick() { if (D.tick(this.data.state, this.now()).length) this._save(); }
  get state() { return this.data.state; }
  me() { return this.userId ? this.state.users[this.userId] : null; }
  isChair() { return this.me()?.role === 'chair'; }
  points() { return this.userId ? D.balance(this.state, this.userId) : 0; }
  // الرتبة في النسخة المحلية: نفس الحساب (مستحقات المهام + المنح)
  earned() { return this.userId ? this.state.ledger.filter(e => e.to === this.userId && (e.reason === 'payout' || e.reason === 'grant')).reduce((a, e) => a + e.amount, 0) : 0; }
  rank() { return D.rankOf(this.earned()); }

  async signUp({ name, password, inviteCode, pseudonym }) {
    if (!strongPassword(String(password || ''))) throw new D.CafeError('WEAK_PASSWORD', PASSWORD_MSG);
    const u = D.registerUser(this.state, { name, inviteCode }, this.now());
    const alias = String(pseudonym || '').trim();
    if (alias) { u.pseudonym = alias; this.state.users[u.id].pseudonym = alias; }
    const salt = rand(12); this.data.auth[u.id] = { salt, hash: await hash(salt, password) };
    this.userId = this.data.session = u.id; this._save(); this._emit(); return u;
  }
  // لوحة الإنجاز (المرحلة 2): إحصاءات كل الأعضاء بالأسماء المستعارة
  async loadLeaderboard() {
    this._lb = Object.values(this.state.users).map(u => {
      const delivered = Object.values(this.state.requests).filter(r => r.claimedBy === u.id && r.deliveredAt).length;
      const accepted = Object.values(this.state.requests).filter(r => r.claimedBy === u.id && r.acceptedAt).length;
      const pointsEarned = this.state.ledger.filter(e => e.to === u.id && e.reason === 'payout').reduce((a, e) => a + e.amount, 0);
      return { pseudonym: u.pseudonym || u.name, me: u.id === this.userId, chair: u.role === 'chair',
        joinedAt: u.createdAt, solved: u.stats.solved, delivered, accepted, pointsEarned };
    });
    this._emit();
    return this._lb;
  }
  leaderboard() { return this._lb || []; }

  async signIn({ name, password }) {
    const u = Object.values(this.state.users).find(x => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    const a = u && this.data.auth[u.id];
    if (!a || a.hash !== await hash(a.salt, String(password || ''))) throw new D.CafeError('BAD_LOGIN', 'الاسم أو كلمة المرور غلط.');
    this.userId = this.data.session = u.id; this._save(); this._emit(); return u;
  }
  signOut() { this.userId = this.data.session = null; this._save(); this._emit(); }

  // دردشة محلية (نسخة التجربة بلا خادم): نفس شكل ما يرجعه الخادم
  chat() {
    const out = { unread: 0, threads: [] };
    if (!this.userId) return out;
    const store = this.data.chat || {}, reads = this.data.chatRead || {};
    for (const r of Object.values(this.state.requests)) {
      if (!r.claimedBy || (r.requesterId !== this.userId && r.claimedBy !== this.userId)) continue;
      if (!D.CHAT_STATUSES.includes(r.status)) continue;
      const list = store[r.id] || [], last = list[list.length - 1];
      const other = this.state.users[r.requesterId === this.userId ? r.claimedBy : r.requesterId];
      const unread = list.filter(m => m.from !== this.userId && m.id > (reads[r.id] || 0)).length;
      out.unread += unread;
      out.threads.push({ requestId: r.id, status: r.status, open: true, mine: r.requesterId === this.userId,
        text: r.text.slice(0, 90), other: other ? (other.pseudonym || other.name) : null,
        lastBody: last ? last.body : null, lastAt: last ? last.at : null,
        lastMine: last ? last.from === this.userId : false, unread });
    }
    out.threads.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
    return out;
  }
  _chatParty(id) {
    const r = this.state.requests[id];
    if (!r) throw new D.CafeError('NO_REQUEST', 'الطلب مش موجود.');
    if (r.requesterId !== this.userId && r.claimedBy !== this.userId) throw new D.CafeError('FORBIDDEN', 'الدردشة دي مش لك.');
    return r;
  }
  async chatList(id, after = 0) {
    const r = this._chatParty(id);
    const list = (this.data.chat || {})[id] || [];
    this.data.chatRead = this.data.chatRead || {};
    this.data.chatRead[id] = list.reduce((a, m) => Math.max(a, m.id), 0);
    this._save();
    const other = this.state.users[r.requesterId === this.userId ? r.claimedBy : r.requesterId];
    return { requestId: id, status: r.status, open: D.CHAT_STATUSES.includes(r.status),
      other: other ? (other.pseudonym || other.name) : null,
      messages: list.filter(m => m.id > after).map(m => ({ id: m.id, body: m.body, at: m.at, mine: m.from === this.userId,
        pseudonym: (this.state.users[m.from] || {}).pseudonym || (this.state.users[m.from] || {}).name })) };
  }
  async chatSend(id, text) {
    const r = this._chatParty(id);
    if (!D.CHAT_STATUSES.includes(r.status)) throw new D.CafeError('CHAT_CLOSED', 'الدردشة مقفولة على الطلب ده.');
    const body = String(text || '').trim();
    if (!body) throw new D.CafeError('BAD_TEXT', 'اكتب رسالة الأول.');
    if (body.length > D.CHAT.MAX_LEN) throw new D.CafeError('BAD_TEXT', 'الرسالة أطول من ' + D.CHAT.MAX_LEN + ' حرفًا.');
    this.data.chat = this.data.chat || {};
    const list = this.data.chat[id] = this.data.chat[id] || [];
    const m = { id: list.length + 1, from: this.userId, body, at: this.now() };
    list.push(m); this._save(); this._emit();
    return { id: m.id, body, at: m.at, mine: true };
  }

  // الدردشة العامة (نسخة التجربة بلا خادم)
  async loadLounge() {
    const me = this.userId, list = this.data.lounge || [];
    const u = id => this.state.users[id] || {};
    return { me: me ? (u(me).pseudonym || u(me).name) : null,
      messages: list.slice(-80).map(m => ({ id: m.id, body: m.body, at: m.at, mine: m.from === me,
        pseudonym: u(m.from).pseudonym || u(m.from).name, chair: u(m.from).role === 'chair' })) };
  }
  async loungeSend(text) {
    if (!this.me()) throw new D.CafeError('NO_USER', 'الدردشة العامة لأعضاء المقهى بس.');
    const body = String(text || '').trim();
    if (!body) throw new D.CafeError('BAD_TEXT', 'اكتب رسالة الأول.');
    if (body.length > 300) throw new D.CafeError('BAD_TEXT', 'الرسالة أطول من 300 حرفًا.');
    this.data.lounge = this.data.lounge || [];
    const m = { id: this.data.lounge.length + 1, from: this.userId, body, at: this.now() };
    this.data.lounge.push(m); this._save();
    return { id: m.id, body, at: m.at, mine: true };
  }
  async loungeDelete(id) {
    if (!this.isChair()) throw new D.CafeError('NOT_CHAIR', 'حذف الرسائل لرئيس المجلس بس.');
    this.data.lounge = (this.data.lounge || []).filter(m => m.id !== id); this._save();
  }

  // تنفيذ إجراء من domain.js باسم المستخدم الحالي
  act(name, args = {}) {
    if (!this.userId) throw new D.CafeError('NO_SESSION', 'سجّل دخولك الأول.');
    this._tick();
    const r = D[name](this.state, this.userId, args, this.now());
    this._save(); this._emit(); return r;
  }
  newInviteCode() { const code = rand(8); this.act('createInvite', { code }); return code; }
  view() {
    this._tick(); const s = this.state, u = this.userId;
    return { board: D.board(s, u), mine: D.myRequests(s, u), tasks: D.myTasks(s, u), disputes: this.isChair() ? D.disputes(s, u) : [],
      invites: this.isChair() ? Object.values(s.invites).filter(i => i.createdBy).sort((a, b) => b.createdAt - a.createdAt) : [],
      meetings: this.isChair() ? Object.values(s.meetings) : Object.values(s.meetings).filter(m => m.requesterId === u || m.solverId === u),
      ledger: s.ledger.filter(e => e.from === u || e.to === u).slice(-30).reverse() };
  }
  // للتجربة فقط: تقديم الساعة لاختبار المهل (3 و10 أيام)
  advanceDays(n) { this.data.offset += n * D.DAY; this._tick(); this._save(); this._emit(); }
  resetAll() { this.data = { state: D.initState(), auth: {}, session: null, offset: 0 }; this.userId = null; this.lastPassword = null; this.members = null; this._save(); this._emit(); }

  // ---------- كلمة المرور من غير إيميل (النسخة المحلية) ----------
  async loadMembers() {
    this.members = Object.values(this.state.users).map(u => ({ id: u.id, name: u.name, pseudonym: u.pseudonym || u.name, role: u.role,
      joinedAt: u.createdAt, points: D.balance(this.state, u.id), solved: u.stats.solved }));
    return this.members;
  }
  async changePassword(current, next) {
    const u = this.me();
    if (!u) throw new D.CafeError('NO_SESSION', 'سجّل دخولك الأول.');
    const pw = String(next || '');
    if (!strongPassword(pw)) throw new D.CafeError('WEAK_PASSWORD', PASSWORD_MSG);
    const a = this.data.auth[u.id];
    if (!a || a.hash !== await hash(a.salt, String(current || ''))) throw new D.CafeError('WRONG_PASSWORD', 'كلمة المرور الحالية غلط.');
    const salt = rand(12);
    this.data.auth[u.id] = { salt, hash: await hash(salt, pw) };
    this._save();
    return true;
  }
  // المرفقات مش موجودة في النسخة المحلية (مفيش مخزن)، فالواجهة بتتعامل معاها كفاضية
  async attachMedia() { return []; }
  async mediaFor() { return []; }

  async resetMemberPassword(id, currentPassword) {
    if (!this.isChair()) throw new D.CafeError('NOT_CHAIR', 'الإجراء ده لرئيس المجلس بس.');
    const u = this.state.users[id];
    if (!u) throw new D.CafeError('NO_USER', 'العضو مش موجود.');
    const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let pw = '';
    for (let i = 0; i < 10; i++) pw += alpha[Math.floor(Math.random() * alpha.length)];
    pw += String(100 + Math.floor(Math.random() * 900));
    const salt = rand(12);
    this.data.auth[u.id] = { salt, hash: await hash(salt, pw) };
    this._save();
    this.lastPassword = { id, pseudonym: u.pseudonym || u.name, name: u.name, password: pw };
    return this.lastPassword;
  }
}

// ---------------------------------------------------------------------------
// الخادم الحقيقي
// ---------------------------------------------------------------------------
// أسماء الدوال في قاعدة البيانات مقابل أسماء الإجراءات في domain.js
const ACTIONS = {
  postRequest: ['cafe_post_request', a => ({ p_text: a.text, p_price: a.price })],
  cancelRequest: ['cafe_cancel_request', a => ({ p_id: a.id })],
  claimRequest: ['cafe_claim_request', a => ({ p_id: a.id })],
  releaseClaim: ['cafe_release_claim', a => ({ p_id: a.id })],
  deliverAnswer: ['cafe_deliver_answer', a => ({ p_id: a.id, p_text: a.text })],
  acceptAnswer: ['cafe_accept_answer', a => ({ p_id: a.id })],
  rejectAnswer: ['cafe_reject_answer', a => ({ p_id: a.id, p_reason: a.reason })],
  acceptRejection: ['cafe_accept_rejection', a => ({ p_id: a.id })],
  objectToRejection: ['cafe_object_rejection', a => ({ p_id: a.id, p_reason: a.reason })],
  reportWrong: ['cafe_report_wrong', a => ({ p_id: a.id, p_reason: a.reason })],
  scheduleMeeting: ['cafe_schedule_meeting', a => ({ p_id: a.id, p_at_ms: a.at })],
  ruleDispute: ['cafe_rule_dispute', a => ({ p_id: a.id, p_outcome: a.outcome, p_share: a.share ?? a.solverShare })],
};

const EMPTY_VIEW = { board: [], mine: [], tasks: [], disputes: [], invites: [], meetings: [], ledger: [] };

export class SupabaseBackend {
  constructor({ url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY, storage = null, client = null,
                pollMs = 20000, autoPoll = true, now = () => Date.now(),
                redirectTo = SITE_URL, href = null } = {}) {
    this.client = client || new SupabaseClient({ url, anonKey, storage, now });
    this.storage = storage;
    this.redirectTo = redirectTo;
    this.href = href;
    this.recovery = false;   // المستخدم فتح لينك استعادة كلمة المرور، فنعرض شاشة كلمة مرور جديدة
    this.notice = null;      // رسالة تظهر مرة واحدة (لينك منتهي مثلًا)
    this.pendingError = null;
    this.pending = this._loadPending();
    this.listeners = new Set();
    this.userId = null;
    this._me = null; this._points = 0; this._view = { ...EMPTY_VIEW }; this._members = 0; this._alias = null;
    this._presence = null;
    this._chat = { unread: 0, threads: [] };
    this._lb = [];
    this.pollMs = pollMs; this.autoPoll = autoPoll; this._timer = null;
    this.ready = this._boot();
  }
  kind() { return 'خادم مشترك (Supabase)'; }
  authKind() { return 'email'; }

  _loadPending() {
    try { const raw = this.storage?.getItem(PENDING_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
  }
  _setPending(p) { this.pending = p; try { this.storage?.setItem(PENDING_KEY, JSON.stringify(p)); } catch { /* التخزين غير متاح */ } }
  _clearPending() { this.pending = null; try { this.storage?.removeItem(PENDING_KEY); } catch { /* التخزين غير متاح */ } }

  // بعد فتح لينك من البريد نمسح الهاش من العنوان حتى لا يُستهلك مرة أخرى عند التحديث
  _clearUrlHash() {
    try {
      if (typeof history !== 'undefined' && typeof location !== 'undefined' && location.hash) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch { /* مش مشكلة */ }
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const f of [...this.listeners]) { try { f(); } catch (e) { console.error(e); } } }

  // الواجهة تسأل عن وجود أعضاء فقط، ومحتواها لا يُستخدم
  get state() { return { users: this._members > 0 ? { count: this._members } : {} }; }
  me() { return this._me; }
  isChair() { return this._me?.role === 'chair'; }
  points() { return this._points; }
  view() { return this._view; }
  // من في المقهى الآن: أسماء مستعارة فقط (أو العدد)، والاسم الحقيقي لا يمر من هنا
  presence() { return this._presence || { mode: 'count', count: 0, members: [], me_pseudonym: null }; }
  // ملخص محادثاتي الخاصة: كم رسالة جديدة وكل المحادثات
  chat() { return this._chat || { unread: 0, threads: [] }; }

  async _presenceTick() {
    try { await this.client.rpc('cafe_heartbeat'); } catch { /* الحضور ليس حرجًا */ }
    const p = await this.client.rpc('cafe_presence_list');
    this._presence = p || null;
    // بنحفظ الاسم المستعار على الظاهر كمان: refresh بيعمل _me جديد، ولازم الاسم المستعار يفضل موجود
    if (p && p.me_pseudonym) {
      this._alias = p.me_pseudonym;
      if (this._me) this._me.pseudonym = p.me_pseudonym;
    }
    try { this._chat = (await this.client.rpc('cafe_chat_summary')) || { unread: 0, threads: [] }; } catch { /* الدردشة ليست حرجة */ }
  }

  // الدردشة الخاصة لكل طلب: صاحب الطلب ومقدّم الإجابة فقط (ورئيس المجلس يقرأ)
  async leaderboardRows() {
    if (!this.client.session) return [];
    this._lb = (await this.client.rpc('cafe_leaderboard')) || [];
    return this._lb;
  }
  leaderboard() { return this._lb || []; }
  async chatSummary() {
    if (!this.client.session) return { unread: 0, threads: [] };
    this._chat = (await this.client.rpc('cafe_chat_summary')) || { unread: 0, threads: [] };
    this._emit();
    return this._chat;
  }
  async chatList(id, after = 0) {
    return await this.client.rpc('cafe_chat_list', { p_id: id, p_after: after });
  }
  async chatSend(id, text) {
    const out = await this.client.rpc('cafe_chat_send', { p_id: id, p_text: text });
    try { this._chat = (await this.client.rpc('cafe_chat_summary')) || this._chat; } catch { /* تجاهل */ }
    return out;
  }

  // الدردشات الخاصة اللي الأعضاء بيعملوها بنفسهم (جروبات بنادي)
  async privateView() { return await this.client.rpc('cafe_private_view'); }
  async privateCreate(title, ids) { return await this.client.rpc('cafe_private_create', { p_title: title, p_members: ids }); }
  async privateReply(id, answer) { return await this.client.rpc('cafe_private_reply', { p_chat: id, p_answer: answer }); }
  async privateSend(id, text) { return await this.client.rpc('cafe_private_send', { p_chat: id, p_text: text }); }
  async privateClose(id) { return await this.client.rpc('cafe_private_close', { p_chat: id }); }
  async privateRead(id) { return await this.client.rpc('cafe_private_read', { p_chat: id }); }
  async membersList() { return await this.client.rpc('cafe_members_list'); }

  // الدردشة العامة (المرحلة 3): الخادم يتحقق من العضوية والحدود
  async loadLounge() { return await this.client.rpc('cafe_lounge_list'); }
  async loungeSend(text) { return await this.client.rpc('cafe_lounge_send', { p_text: text }); }
  async loungeDelete(id) { return await this.client.rpc('cafe_lounge_delete', { p_id: id }); }

  async _boot() {
    try {
      await this.client.load();
      // هل وصل المستخدم من لينك في بريده (تأكيد أو استعادة كلمة مرور)؟
      const link = parseAuthRedirect(this.href ?? (typeof location !== 'undefined' ? location.href : ''));
      if (link.hasParams) {
        if (link.access_token) {
          this.client.setSessionFromTokens(link);
          if (link.type === 'recovery') this.recovery = true;
        } else if (link.error) {
          this.notice = link.error_code || link.error;
        }
        this._clearUrlHash();
      }
      if (this.recovery) { this._emit(); return this; }
      if (this.client.session && this.pending) {
        // حساب اتأكد بريده: نكمّل إنشاء الملف الذي لم يُنشأ وقت التسجيل
        try {
          await this.client.rpc('cafe_register', { p_name: this.pending.name, p_invite: this.pending.invite, p_pseudonym: this.pending.pseudonym });
          this._clearPending();
        } catch (e) { this.pendingError = e; console.error('مش قادرين نكمّل التسجيل', e); }
      }
      if (this.client.session) await this.refresh();
      else {
        const st = await this.client.rpc('cafe_public_stats', {}, { anon: true });
        this._members = st?.members ?? 0;
      }
    } catch (e) { console.error('مش قادرين نحمّل الجلسة', e); }
    this._startPolling();
    this._emit();
    return this;
  }

  _apply(v) {
    if (!v || !v.me) {
      this._me = null; this.userId = null; this._points = 0;
      this._view = { ...EMPTY_VIEW };
      this._chat = { unread: 0, threads: [] };
      return;
    }
    this._me = { id: v.me.id, name: v.me.name, pseudonym: v.me.pseudonym || this._alias || undefined, role: v.me.role, createdAt: v.me.createdAt, stats: v.me.stats || {} };
    this.userId = v.me.id;
    this._points = v.points ?? 0;
    this._members = v.memberCount ?? 0;
    this._view = {
      board: v.board || [], mine: v.mine || [], tasks: v.tasks || [],
      disputes: v.disputes || [], invites: v.invites || [],
      meetings: v.meetings || [], ledger: v.ledger || [],
    };
  }

  // يقرأ الحالة من الخادم (وهو الذي يقدّم المهل أيضًا)
  async refresh() {
    if (!this.client.session) { this._apply(null); this._emit(); return null; }
    const v = await this.client.rpc('cafe_view');
    this._apply(v);
    if (v && v.me) {
      try { this.stats = await this.client.rpc('cafe_my_stats'); } catch { /* الرتبة تتحسب محليًا لو فشلت */ }
      try { await this._presenceTick(); } catch { /* تجاهل */ }
    }
    this._emit();
    return v;
  }

  // رتبة العضو الحالي (من اللي كسبه فعلاً)
  rank() {
    const earned = this.stats && typeof this.stats.earned === 'number'
      ? this.stats.earned
      : (this.view() && this.view().earned) || 0;
    return D.rankOf(earned);
  }

  // التحديث التلقائي: بيسأل الخادم كل pollMs، وبيقف خالص لما التاب مش ظاهر
  // (عشان ما ناكلش داتا المستخدم وهو مش باصص)، وبيحدّث فورًا أول ما يرجع.
  _startPolling() {
    if (!this.autoPoll || !this.pollMs || this._timer || !this.client.session) return;
    const hidden = () => (typeof document !== 'undefined' && document.hidden);
    this._timer = setInterval(() => {
      if (hidden()) return;
      this.refresh().catch(() => { /* الشبكة فصلت، نحاول في المرة القادمة */ });
    }, this.pollMs);
    if (this._timer?.unref) this._timer.unref();
    if (typeof document !== 'undefined' && !this._vis) {
      this._vis = () => { if (!document.hidden) this.refresh().catch(() => { /* تجاهل */ }); };
      document.addEventListener('visibilitychange', this._vis);
    }
  }
  _stopPolling() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    if (this._vis && typeof document !== 'undefined') { document.removeEventListener('visibilitychange', this._vis); this._vis = null; }
  }
  // الوضع الخفيف بيبطّأ السؤال (مش بيقفّه): النقاط والحالة بتفضل توصل
  setPollMs(ms) {
    const next = Number(ms) || 0;
    if (next === this.pollMs) return;
    this.pollMs = next;
    this._stopPolling();
    this._startPolling();
  }

  async signUp({ name, email, password, inviteCode, pseudonym }) {
    const pw = String(password || '');
    const mail = cleanEmail(email);
    const nm = String(name || '').trim().replace(/\s+/g, ' ');
    const alias = String(pseudonym || '').trim().replace(/\s+/g, ' ');
    if (nm.length < 2) throw new D.CafeError('BAD_NAME', 'اكتب اسمك (حرفين على الأقل).');
    if (alias.length < 2 || alias.length > 20) throw new D.CafeError('BAD_ALIAS', 'الاسم المستعار من 2 إلى 20 حرفًا.');
    if (!isEmail(mail)) throw new D.CafeError('BAD_EMAIL', 'اكتب بريدك صح، مثل name@gmail.com.');
    if (!strongPassword(pw)) throw new D.CafeError('WEAK_PASSWORD', PASSWORD_MSG);
    const invite = String(inviteCode || '').trim().toUpperCase();
    // نفحص الدعوة قبل إنشاء أي حساب، حتى لا نترك حسابات ناقصة
    const st = await this.client.rpc('cafe_invite_status', { p_code: invite }, { anon: true });
    if (!st || !st.valid) {
      throw new D.CafeError(st?.reason || 'BAD_INVITE',
        st?.reason === 'INVITE_USED' ? 'رمز الدعوة اتستخدم قبل كده.' : 'رمز الدعوة غلط.');
    }
    const res = await this.client.signUp(mail, pw, { redirectTo: this.redirectTo });
    // نحتفظ بالاسم والدعوة حتى لو احتاج الحساب تأكيد بريد: يكمل التسجيل بعد فتح اللينك
    this._setPending({ name: nm, invite, email: mail, pseudonym: alias });
    if (!res.session) return { pending: true, email: mail };
    await this.client.rpc('cafe_register', { p_name: nm, p_invite: invite, p_pseudonym: alias });
    this._clearPending();
    await this.refresh();
    this._startPolling();
    return { pending: false, me: this.me() };
  }

  async signIn({ email, password }) {
    const mail = cleanEmail(email);
    if (!isEmail(mail)) throw new D.CafeError('BAD_EMAIL', 'اكتب البريد اللي سجّلت بيه، مثل name@gmail.com.');

    // قفل المحاولات: بنسأل الخادم الأول (هو اللي بيعدّ وبيقفل، مش المتصفح)
    let gate = null;
    try { gate = await this.client.rpc('cafe_login_check', { p_email: mail }, { anon: true }); } catch { gate = null; }
    if (gate && gate.allowed === false) throw new D.CafeError('LOCKED', gate.message || 'محاولات كتير غلط، جرّب بعد شوية.');

    try {
      await this.client.signInWithPassword(mail, String(password || ''));
    } catch (e) {
      let msg = 'البريد أو كلمة المرور غلط.';
      try {
        const r = await this.client.rpc('cafe_login_failed', { p_email: mail }, { anon: true });
        if (r && typeof r.remaining === 'number' && r.remaining <= 2) {
          msg = r.remaining > 0
            ? `البريد أو كلمة المرور غلط. فاضل ${r.remaining} محاولة قبل ما الحساب يتقفل 15 دقيقة.`
            : 'البريد أو كلمة المرور غلط. الحساب مقفول 15 دقيقة.';
        }
      } catch { /* لو العدّ فشل، الرسالة الافتراضية */ }
      throw new D.CafeError('BAD_LOGIN', msg);
    }
    try { await this.client.rpc('cafe_login_ok', { p_email: mail }, { anon: true }); } catch { /* مش حرج */ }
    let v = null;
    try { v = await this.refresh(); } catch { v = null; }
    if (!v || !v.me) {
      // الحساب موجود في الخادم لكن ملفه ناقص (تأكيد بريد لم يكتمل، أو انقطعت العملية)
      if (this.pending) {
        try {
          await this.client.rpc('cafe_register', { p_name: this.pending.name, p_invite: this.pending.invite, p_pseudonym: this.pending.pseudonym });
          this._clearPending();
          await this.refresh();
          if (this.me()) { this._startPolling(); return this.me(); }
        } catch (e) { await this.client.signOut(); throw e; }
      }
      await this.client.signOut();
      this._apply(null); this._emit();
      throw new D.CafeError('NO_USER', 'الحساب مش مكتمل. اعمل حساب جديد برمز دعوة.');
    }
    this._startPolling();
    return this.me();
  }

  // يبعت لينك استعادة كلمة المرور على البريد
  // خطأ الإيميل يتحوّل لرسالة عربية مفهومة بدل خطأ الخادم الخام
  _emailFail(e) {
    const m = String((e && (e.message || e.error_description || e.detail)) || '');
    if (/rate limit|too many|429|over_email_send_rate_limit|email.*limit|smtp/i.test(m)) {
      return new D.CafeError('EMAIL_LIMIT',
        'إرسال الإيميلات واقف دلوقتي. المشكلة مش في حسابك: رئيس المجلس يعملك كلمة مرور جديدة، أو جرّب تاني بعد شوية.');
    }
    return e instanceof D.CafeError ? e : new D.CafeError('EMAIL_FAIL', 'مش قادرين نبعت الإيميل دلوقتي. جرّب تاني، أو اطلب من رئيس المجلس كلمة مرور جديدة.');
  }

  async requestPasswordReset(email) {
    const mail = cleanEmail(email);
    if (!isEmail(mail)) throw new D.CafeError('BAD_EMAIL', 'اكتب بريدك صح، مثل name@gmail.com.');
    try { await this.client.requestPasswordReset(mail, { redirectTo: this.redirectTo }); }
    catch (e) { throw this._emailFail(e); }
    return true;
  }

  async resendConfirmation(email) {
    const mail = cleanEmail(email);
    if (!isEmail(mail)) throw new D.CafeError('BAD_EMAIL', 'اكتب بريدك صح.');
    try { await this.client.resendConfirmation(mail, { redirectTo: this.redirectTo }); }
    catch (e) { throw this._emailFail(e); }
    return true;
  }

  // بعد فتح لينك الاستعادة: يضع كلمة المرور الجديدة ويدخل المقهى
  async setNewPassword(password) {
    const pw = String(password || '');
    if (!strongPassword(pw)) throw new D.CafeError('WEAK_PASSWORD', PASSWORD_MSG);
    await this.client.updatePassword(pw);
    this.recovery = false;
    await this.refresh();
    this._startPolling();
    return this.me();
  }

  // المستخدم أغلق شاشة الاستعادة بدون تغيير كلمة المرور
  async cancelRecovery() {
    this.recovery = false;
    await this.client.signOut();
    this._apply(null); this._emit();
  }

  async signOut() {
    this._stopPolling();
    await this.client.signOut();
    this._apply(null);
    try { const st = await this.client.rpc('cafe_public_stats', {}, { anon: true }); this._members = st?.members ?? 0; } catch { /* غير مهم */ }
    this._emit();
  }

  async act(name, args = {}) {
    if (!this.client.session) throw new D.CafeError('NO_SESSION', 'سجّل دخولك الأول.');
    const entry = ACTIONS[name];
    if (!entry) throw new D.CafeError('NO_ACTION', 'إجراء مش معروف.');
    const [fn, map] = entry;
    const out = await this.client.rpc(fn, map(args));
    await this.refresh();
    return out;
  }

  async newInviteCode() {
    const code = await this.client.rpc('cafe_create_invite');
    await this.refresh();
    return code;
  }

  // ---------- الصور والفويس مع الطلب ----------
  // يرفع الملفات في المخزن ثم يسجّلها على الطلب. لو رفع ملف فشل، الباقي بيكمل
  // والخطأ بيطلع للواجهة بالعربي، والطلب نفسه بيكون اتنشر خلاص.
  async attachMedia(requestId, images = [], voice = null) {
    const me = this.me();
    if (!me) throw new D.CafeError('NO_SESSION', 'سجّل دخولك الأول.');
    const made = [];
    const stamp = Date.now().toString(36);
    let i = 0;
    for (const img of images) {
      const path = `${me.id}/${requestId}/${stamp}-${i++}.jpg`;
      await this.client.uploadObject('request-media', path, img.blob, 'image/jpeg');
      await this.client.rpc('cafe_add_media', { p_request_id: requestId, p_kind: 'image', p_path: path, p_mime: 'image/jpeg', p_bytes: img.blob.size, p_duration_ms: null });
      made.push(path);
    }
    if (voice && voice.blob) {
      const ext = /mp4/.test(voice.mime) ? 'm4a' : /ogg/.test(voice.mime) ? 'ogg' : 'webm';
      const path = `${me.id}/${requestId}/${stamp}-v.${ext}`;
      await this.client.uploadObject('request-media', path, voice.blob, voice.mime || 'audio/webm');
      await this.client.rpc('cafe_add_media', { p_request_id: requestId, p_kind: 'voice', p_path: path, p_mime: voice.mime || 'audio/webm', p_bytes: voice.blob.size, p_duration_ms: Math.round(voice.durationMs || 0) });
      made.push(path);
    }
    return made;
  }

  // قائمة مرفقات طلب بلينكات موقّعة مؤقتة (صاحب الطلب أو المجيب أو رئيس المجلس)
  async mediaFor(requestId) {
    const list = await this.client.rpc('cafe_request_media', { p_request_id: requestId });
    const out = [];
    for (const m of (list || [])) {
      let url = null;
      try { url = await this.client.signedUrl('request-media', m.path, 600); } catch { url = null; }
      out.push({ ...m, url });
    }
    return out;
  }

  // أدوات التجربة: تقديم الساعة ومسح البيانات (لرئيس المجلس فقط، والقاعدة تتحقق من ذلك)

  // ---------- كلمة المرور من غير إيميل ----------
  // قائمة الأعضاء (رئيس المجلس فقط — القاعدة ترفض غيره)
  // membersList (من غير this) هي دالة rpc للأعضاء؛ نتيجة التحميل بتتخزن في this.members
  async loadMembers() { this.members = await this.client.rpc('cafe_members_admin'); return this.members; }
  // تعطيل/تفعيل وحذف نهائي — القاعدة نفسها بترفض أي حد غير رئيس المجلس
  async setMemberDisabled(id, disabled) { const r = await this.client.rpc('cafe_member_set_disabled', { p_target: id, p_disabled: !!disabled }); await this.loadMembers(); return r; }
  async deleteMember(id, confirmText) { const r = await this.client.rpc('cafe_member_delete', { p_target: id, p_confirm: String(confirmText || '') }); await this.loadMembers(); return r; }
  async adminAudit() { return await this.client.rpc('cafe_admin_audit', { p_limit: 50 }); }
  // الهوية: العضو بيحفظ هويته، ورئيس المجلس بس بيقراها (وكل قراءة بتتسجل)
  async saveIdentity({ realName, phone, email }) { return await this.client.rpc('cafe_identity_save', { p_real_name: realName, p_phone: phone, p_email: email }); }
  async identityStatus() { return await this.client.rpc('cafe_identity_status'); }
  async identityRead(id) { return await this.client.rpc('cafe_identity_read', { p_profile_id: id }); }
  async identityAudit() { return await this.client.rpc('cafe_identity_audit', { p_limit: 50 }); }
  async identityMissing() { return await this.client.rpc('cafe_identity_missing'); }
  // الرهانات (باب سالم): القاعدة هي اللي بتحمي النقاط، والدفتر هو اللي بيتحرك
  async betsList() { return await this.client.rpc('cafe_bets_list'); }
  async betCreate(question, kind) { return await this.client.rpc('cafe_bet_create', { p_question: question, p_kind: kind || 'yesno' }); }
  async betStake(id, prediction, amount) { const r = await this.client.rpc('cafe_bet_stake', { p_bet_id: id, p_prediction: prediction, p_amount: Number(amount) }); await this.refresh(); return r; }
  async betClose(id) { return await this.client.rpc('cafe_bet_close', { p_bet_id: id }); }
  async betSettle(id, answer) { const r = await this.client.rpc('cafe_bet_settle', { p_bet_id: id, p_answer: answer }); await this.refresh(); return r; }
  async betVoid(id) { const r = await this.client.rpc('cafe_bet_void', { p_bet_id: id }); await this.refresh(); return r; }
  // المهمة السرية (باب كمال): عرض من عضو لعضو بسعر، ورئيس المجلس بيوافق الأول
  async secretMine() { return await this.client.rpc('cafe_secret_mine'); }
  async secretAuthored() { return await this.client.rpc('cafe_secret_authored'); }
  async secretCreate(targetId, text, price, days, penaltyPercent) { const r = await this.client.rpc('cafe_secret_create', { p_target: targetId, p_text: text, p_price: Number(price), p_days: days ? Number(days) : null, p_penalty_percent: penaltyPercent === '' || penaltyPercent == null ? null : Number(penaltyPercent) }); await this.refresh(); return r; }
  async secretRespond(id, accept) { const r = await this.client.rpc('cafe_secret_respond', { p_id: id, p_accept: !!accept }); await this.refresh(); return r; }
  async secretReoffer(id, targetId, price) { const r = await this.client.rpc('cafe_secret_reoffer', { p_id: id, p_target: targetId, p_price: Number(price) }); await this.refresh(); return r; }
  async secretWithdraw(id) { return await this.client.rpc('cafe_secret_withdraw', { p_id: id }); }
  async secretAgreePrice(id, price) { const r = await this.client.rpc('cafe_secret_agree_price', { p_id: id, p_price: Number(price) }); await this.refresh(); return r; }
  async secretChairList() { return await this.client.rpc('cafe_secret_chair_list'); }
  async secretDeliver(id) { return await this.client.rpc('cafe_secret_deliver', { p_id: id }); }
  async secretAuthorDecide(id, approve, reason) { const r = await this.client.rpc('cafe_secret_author_decide', { p_id: id, p_approve: !!approve, p_reason: reason || null }); await this.refresh(); return r; }
  async secretChairRule(id, release, note) { const r = await this.client.rpc('cafe_secret_chair_rule', { p_id: id, p_release: !!release, p_note: note || null }); await this.refresh(); return r; }
  async secretChairDecide(id, approve, note) { const r = await this.client.rpc('cafe_secret_chair_decide', { p_id: id, p_approve: !!approve, p_note: note || null }); await this.refresh(); return r; }
  // مهمة اليوم
  async dailyToday() { return await this.client.rpc('cafe_daily_today'); }
  async dailyClaim() { const r = await this.client.rpc('cafe_daily_claim'); await this.refresh(); return r; }
  async dailySet(text, points) { return await this.client.rpc('cafe_daily_set', { p_text: text, p_points: Number(points) }); }
  async dailySetDay(day, text, points) { return await this.client.rpc('cafe_daily_set_day', { p_day: day, p_text: text, p_points: Number(points) }); }
  async dailyUpcoming() { return await this.client.rpc('cafe_daily_upcoming'); }
  // الأسئلة والجوائز
  async qaList() { return await this.client.rpc('cafe_qa_list', { p_limit: 30 }); }
  async qaWeekly() { return await this.client.rpc('cafe_qa_weekly'); }
  async qaAsk(text) { return await this.client.rpc('cafe_qa_ask', { p_text: text }); }
  async qaAnswer(qid, body, source) { const r = await this.client.rpc('cafe_qa_answer', { p_question: qid, p_body: body, p_source: source || null }); await this.refresh(); return r; }
  async qaAccept(aid) { const r = await this.client.rpc('cafe_qa_accept', { p_answer: aid }); await this.refresh(); return r; }
  async qaWeeklyOpen(text) { return await this.client.rpc('cafe_qa_weekly_open', { p_text: text }); }
  async qaWeeklyPick(aid) { const r = await this.client.rpc('cafe_qa_weekly_pick', { p_answer: aid }); await this.refresh(); return r; }

  // العضو يغيّر كلمته بنفسه: الخادم يتأكد من الحالية ويشفّر الجديدة
  async changePassword(current, next) {
    const pw = String(next || '');
    if (!strongPassword(pw)) throw new D.CafeError('WEAK_PASSWORD', PASSWORD_MSG);
    await this.client.rpc('cafe_change_own_password', { p_current: String(current || ''), p_new: pw });
    return true;
  }

  // رئيس المجلس يعمل كلمة مرور جديدة لعضو، وتظهر مرة واحدة عشان يبعتها له بنفسه
  async resetMemberPassword(id, currentPassword) {
    const r = await this.client.rpc('cafe_reset_member_password', { p_id: id, p_current: String(currentPassword || '') });
    this.lastPassword = r;
    try { await this.loadMembers(); } catch { /* القائمة تتحدّث في المرة الجاية */ }
    return r;
  }
}

// اختيار الطبقة: الخادم لو الإعدادات موجودة، وإلا النسخة المحلية
export function createBackend(storage = null, opts = {}) {
  const url = opts.url ?? SUPABASE_URL;
  const anonKey = opts.anonKey ?? SUPABASE_ANON_KEY;
  if (url && anonKey) return new SupabaseBackend({ storage, ...opts, url, anonKey });
  return new LocalBackend(storage);
}
