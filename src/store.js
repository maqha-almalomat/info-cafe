// طبقة البيانات.
// LocalBackend = نسخة تجريبية على متصفح واحد (localStorage) — تبقى للاختبارات وللتشغيل بدون إنترنت.
// SupabaseBackend = النسخة الحقيقية: حسابات ونقاط وطلبات مشتركة بين كل الأجهزة، والقواعد نفسها محفوظة داخل قاعدة البيانات.
// الواجهة (ui.js) تتعامل مع نفس الدوال في الحالتين.
import * as D from './domain.js';
import { SupabaseClient, emailForName } from './supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_EMAIL_DOMAIN } from './config.js';

const KEY = 'info_cafe_demo_v1';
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
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const f of this.listeners) f(); }
  _save() { try { this.storage?.setItem(KEY, JSON.stringify(this.data)); } catch { this.persistent = false; } }
  _tick() { if (D.tick(this.data.state, this.now()).length) this._save(); }
  get state() { return this.data.state; }
  me() { return this.userId ? this.state.users[this.userId] : null; }
  isChair() { return this.me()?.role === 'chair'; }
  points() { return this.userId ? D.balance(this.state, this.userId) : 0; }

  async signUp({ name, password, inviteCode }) {
    if (String(password || '').length < 6) throw new D.CafeError('BAD_PASSWORD', 'كلمة المرور 6 أحرف على الأقل.');
    const u = D.registerUser(this.state, { name, inviteCode }, this.now());
    const salt = rand(12); this.data.auth[u.id] = { salt, hash: await hash(salt, password) };
    this.userId = this.data.session = u.id; this._save(); this._emit(); return u;
  }
  async signIn({ name, password }) {
    const u = Object.values(this.state.users).find(x => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
    const a = u && this.data.auth[u.id];
    if (!a || a.hash !== await hash(a.salt, String(password || ''))) throw new D.CafeError('BAD_LOGIN', 'الاسم أو كلمة المرور غير صحيحة.');
    this.userId = this.data.session = u.id; this._save(); this._emit(); return u;
  }
  signOut() { this.userId = this.data.session = null; this._save(); this._emit(); }

  // تنفيذ إجراء من domain.js باسم المستخدم الحالي
  act(name, args = {}) {
    if (!this.userId) throw new D.CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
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
  resetAll() { this.data = { state: D.initState(), auth: {}, session: null, offset: 0 }; this.userId = null; this._save(); this._emit(); }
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
                pollMs = 20000, autoPoll = true, now = () => Date.now(), emailDomain = AUTH_EMAIL_DOMAIN } = {}) {
    this.client = client || new SupabaseClient({ url, anonKey, storage, now });
    this.emailDomain = emailDomain;
    this.listeners = new Set();
    this.userId = null;
    this._me = null; this._points = 0; this._view = { ...EMPTY_VIEW }; this._members = 0;
    this.pollMs = pollMs; this.autoPoll = autoPoll; this._timer = null;
    this.ready = this._boot();
  }
  kind() { return 'خادم مشترك (Supabase)'; }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const f of [...this.listeners]) { try { f(); } catch (e) { console.error(e); } } }

  // الواجهة تسأل عن وجود أعضاء فقط، ومحتواها لا يُستخدم
  get state() { return { users: this._members > 0 ? { count: this._members } : {} }; }
  me() { return this._me; }
  isChair() { return this._me?.role === 'chair'; }
  points() { return this._points; }
  view() { return this._view; }

  async _boot() {
    try {
      await this.client.load();
      if (this.client.session) await this.refresh();
      else {
        const st = await this.client.rpc('cafe_public_stats', {}, { anon: true });
        this._members = st?.members ?? 0;
      }
    } catch (e) { console.error('تعذّر تحميل الجلسة', e); }
    this._startPolling();
    this._emit();
    return this;
  }

  _apply(v) {
    if (!v || !v.me) {
      this._me = null; this.userId = null; this._points = 0;
      this._view = { ...EMPTY_VIEW };
      return;
    }
    this._me = { id: v.me.id, name: v.me.name, role: v.me.role, createdAt: v.me.createdAt, stats: v.me.stats || {} };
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
    this._emit();
    return v;
  }

  _startPolling() {
    if (!this.autoPoll || !this.pollMs || this._timer || !this.client.session) return;
    this._timer = setInterval(() => { this.refresh().catch(() => { /* الشبكة فصلت، نحاول في المرة القادمة */ }); }, this.pollMs);
    if (this._timer?.unref) this._timer.unref();
  }
  _stopPolling() { if (this._timer) { clearInterval(this._timer); this._timer = null; } }

  async signUp({ name, password, inviteCode }) {
    const pw = String(password || '');
    if (pw.length < 6) throw new D.CafeError('BAD_PASSWORD', 'كلمة المرور 6 أحرف على الأقل.');
    const invite = String(inviteCode || '').trim().toUpperCase();
    // نفحص الدعوة قبل إنشاء أي حساب، حتى لا نترك حسابات ناقصة
    const st = await this.client.rpc('cafe_invite_status', { p_code: invite }, { anon: true });
    if (!st || !st.valid) {
      throw new D.CafeError(st?.reason || 'BAD_INVITE',
        st?.reason === 'INVITE_USED' ? 'رابط الدعوة استُخدم من قبل.' : 'رابط الدعوة غير صالح.');
    }
    const email = await emailForName(name, this.emailDomain);
    const res = await this.client.signUp(email, pw);
    if (!res.session) await this.client.signInWithPassword(email, pw);
    await this.client.rpc('cafe_register', { p_name: String(name || '').trim(), p_invite: invite });
    await this.refresh();
    this._startPolling();
    return this.me();
  }

  async signIn({ name, password }) {
    const email = await emailForName(name, this.emailDomain);
    await this.client.signInWithPassword(email, String(password || ''));
    const v = await this.refresh();
    if (!v || !v.me) {
      await this.client.signOut();
      this._apply(null); this._emit();
      throw new D.CafeError('NO_USER', 'الحساب مش مكتمل. اعمل حساب جديد برمز دعوة.');
    }
    this._startPolling();
    return this.me();
  }

  async signOut() {
    this._stopPolling();
    await this.client.signOut();
    this._apply(null);
    try { const st = await this.client.rpc('cafe_public_stats', {}, { anon: true }); this._members = st?.members ?? 0; } catch { /* غير مهم */ }
    this._emit();
  }

  async act(name, args = {}) {
    if (!this.client.session) throw new D.CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
    const entry = ACTIONS[name];
    if (!entry) throw new D.CafeError('NO_ACTION', 'إجراء غير معروف.');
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

  // أدوات التجربة: تقديم الساعة ومسح البيانات (لرئيس المجلس فقط، والقاعدة تتحقق من ذلك)
  async advanceDays(n) { await this.client.rpc('cafe_advance_days', { p_days: n }); await this.refresh(); }
  async resetAll() { await this.client.rpc('cafe_reset_all'); await this.refresh(); }
}

// اختيار الطبقة: الخادم لو الإعدادات موجودة، وإلا النسخة المحلية
export function createBackend(storage = null, opts = {}) {
  const url = opts.url ?? SUPABASE_URL;
  const anonKey = opts.anonKey ?? SUPABASE_ANON_KEY;
  if (url && anonKey) return new SupabaseBackend({ storage, ...opts, url, anonKey });
  return new LocalBackend(storage);
}
