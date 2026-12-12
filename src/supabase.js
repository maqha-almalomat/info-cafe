// عميل صغير لـ Supabase: تسجيل الدخول (Auth) ونداء الدوال (RPC) بدون أي مكتبة خارجية.
// السبب: المشروع بلا أدوات بناء، وكل ما نحتاجه نداءات HTTPS بسيطة.
import { CafeError } from './domain.js';

const SESSION_KEY = 'info_cafe_session_v1';

// ترجمة أخطاء Supabase الإنجليزية إلى رسائل عربية واضحة
const AUTH_ERRORS = {
  invalid_credentials: ['BAD_LOGIN', 'الاسم أو كلمة المرور غير صحيحة.'],
  invalid_grant: ['BAD_LOGIN', 'الاسم أو كلمة المرور غير صحيحة.'],
  user_already_exists: ['NAME_TAKEN', 'الاسم مستخدم.'],
  email_exists: ['NAME_TAKEN', 'الاسم مستخدم.'],
  weak_password: ['BAD_PASSWORD', 'كلمة المرور ضعيفة، جرّب كلمة أطول.'],
  email_not_confirmed: ['NEED_CONFIRM', 'لازم تأكد بريدك الأول. افتح اللينك اللي بعتناه على بريدك وبعدها ادخل.'],
  otp_expired: ['LINK_EXPIRED', 'اللينك انتهت صلاحيته. اطلب لينك جديد.'],
  flow_state_expired: ['LINK_EXPIRED', 'اللينك انتهت صلاحيته. اطلب لينك جديد.'],
  flow_state_not_found: ['LINK_EXPIRED', 'اللينك مش صالح. اطلب لينك جديد.'],
  same_password: ['SAME_PASSWORD', 'كلمة المرور الجديدة لازم تختلف عن القديمة.'],
  over_email_send_rate_limit: ['RATE_LIMIT', 'محاولات كتير، استنى شوية وجرّب تاني.'],
  over_request_rate_limit: ['RATE_LIMIT', 'محاولات كتير، استنى شوية وجرّب تاني.'],
  signup_disabled: ['SIGNUP_OFF', 'فتح حسابات جديدة مقفول حاليًا.'],
  email_address_invalid: ['BAD_EMAIL', 'البريد ده مش صالح، راجع كتابته.'],
  validation_failed: ['BAD_INPUT', 'البيانات غير صالحة.'],
};

function authError(res) {
  const d = res.data || {};
  const code = d.code || d.error_code || d.error || '';
  const known = AUTH_ERRORS[code];
  if (known) return new CafeError(known[0], known[1]);
  const raw = d.msg || d.message || d.error_description || '';
  if (/invalid login credentials/i.test(raw)) return new CafeError('BAD_LOGIN', 'الاسم أو كلمة المرور غير صحيحة.');
  if (/already registered|already exists/i.test(raw)) return new CafeError('NAME_TAKEN', 'الاسم مستخدم.');
  if (/password/i.test(raw) && /least|weak|short/i.test(raw)) return new CafeError('BAD_PASSWORD', 'كلمة المرور 6 أحرف على الأقل.');
  if (/validate email|invalid format|invalid email/i.test(raw)) return new CafeError('BAD_EMAIL', 'الإيميل مش مظبوط، اكتبه من غير مسافات.');
  return new CafeError(code || 'AUTH_ERROR', raw || 'تعذّر إتمام العملية مع الخادم.');
}

// أخطاء دوال قاعدة البيانات: الرسالة عربية من السيرفر، والرمز في details
function rpcError(res) {
  const d = res.data || {};
  const code = typeof d.details === 'string' && /^[A-Z_]+$/.test(d.details) ? d.details : (d.code || 'RPC_ERROR');
  const msg = d.message || 'تعذّر تنفيذ العملية.';
  if (/JWT expired|invalid JWT|JWT/i.test(msg)) return new CafeError('NO_SESSION', 'انتهت الجلسة. سجّل الدخول من جديد.');
  return new CafeError(code, msg);
}


// بريد حقيقي: الحساب الآن بالإيميل وكلمة المرور، والبريد يأتي من شاشة التسجيل.

// اللصق من الموبايل بيجيب معاه مسافات ومحارف اتجاه مش مرئية (U+200E/200F/202A-202E/2066-2069/ZWNJ)
// و supabase بيرفضها كأن البريد غلط. بننضّف القيمة قبل أي إرسال.
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u00A0\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\uFFF9-\uFFFB]/g;
export function cleanEmail(v) {
  return String(v ?? '').replace(INVISIBLE, '').replace(/\s+/g, '').toLowerCase();
}
export function isEmail(s) {
  const v = cleanEmail(s);
  return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v) && v.length <= 254;
}

// يقرأ ما يعيده Supabase في عنوان الصفحة بعد الضغط على لينك في البريد:
//   تأكيد/استعادة:  #access_token=...&refresh_token=...&type=signup|recovery
//   خطأ:            #error=access_denied&error_code=otp_expired&error_description=...
// يُرجع { hasParams, access_token, refresh_token, type, error, error_code }
export function parseAuthRedirect(href) {
  const out = { hasParams: false, access_token: null, refresh_token: null, type: null, error: null, error_code: null };
  const raw = String(href || '');
  const hashAt = raw.indexOf('#');
  if (hashAt < 0) return out;
  const params = new URLSearchParams(raw.slice(hashAt + 1));
  if (![...params.keys()].length) return out;
  out.hasParams = true;
  out.access_token = params.get('access_token');
  out.refresh_token = params.get('refresh_token');
  out.type = params.get('type');
  out.error = params.get('error');
  out.error_code = params.get('error_code');
  return out;
}

export class SupabaseClient {
  constructor({ url, anonKey, fetch: fetchImpl = null, storage = null, now = () => Date.now() }) {
    this.url = String(url || '').replace(/\/+$/, '');
    this.anonKey = anonKey;
    this._fetch = fetchImpl || ((...a) => fetch(...a));
    this.storage = storage;
    this.now = now;
    this.session = null;
  }

  async load() {
    try {
      const raw = this.storage?.getItem(SESSION_KEY);
      this.session = raw ? JSON.parse(raw) : null;
    } catch { this.session = null; }
    return this.session;
  }
  _save(s) {
    this.session = s || null;
    try { if (s) this.storage?.setItem(SESSION_KEY, JSON.stringify(s)); else this.storage?.removeItem(SESSION_KEY); } catch { /* التخزين غير متاح */ }
  }
  _storeTokens(d) {
    this._save({
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: this.now() + (Number(d.expires_in) || 3600) * 1000,
      user: d.user || this.session?.user || null,
    });
  }

  async _req(path, { method = 'GET', body, token } = {}) {
    const headers = { apikey: this.anonKey, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await this._fetch(this.url + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
    return { ok: res.ok, status: res.status, data };
  }

  async signUp(email, password, { redirectTo = '' } = {}) {
    const q = redirectTo ? '?redirect_to=' + encodeURIComponent(redirectTo) : '';
    const r = await this._req('/auth/v1/signup' + q, { method: 'POST', body: { email, password } });
    if (!r.ok) throw authError(r);
    // لو تأكيد البريد مفعّل: يرجع المستخدم بلا جلسة، ولازم يفتح اللينك اللي في بريده
    if (!r.data?.access_token) return { session: null, user: r.data?.user ?? null };
    this._storeTokens(r.data);
    return { session: this.session, user: r.data.user };
  }

  // يبعت لينك استعادة كلمة المرور. Supabase لا يقول إن البريد غير مسجّل (حماية للخصوصية).
  async requestPasswordReset(email, { redirectTo = '' } = {}) {
    const q = redirectTo ? '?redirect_to=' + encodeURIComponent(redirectTo) : '';
    const r = await this._req('/auth/v1/recover' + q, { method: 'POST', body: { email } });
    if (!r.ok) throw authError(r);
    return true;
  }

  // يعيد إرسال لينك تأكيد البريد
  async resendConfirmation(email, { redirectTo = '' } = {}) {
    const q = redirectTo ? '?redirect_to=' + encodeURIComponent(redirectTo) : '';
    const r = await this._req('/auth/v1/resend' + q, { method: 'POST', body: { type: 'signup', email } });
    if (!r.ok) throw authError(r);
    return true;
  }

  // يضع كلمة مرور جديدة للحساب صاحب الجلسة الحالية (بعد فتح لينك الاستعادة)
  async updatePassword(password) {
    if (!this.session) throw new CafeError('NO_SESSION', 'اللينك انتهت صلاحيته. اطلب لينك جديد.');
    if (this.session.expires_at && this.now() > this.session.expires_at - 60000) await this.refresh();
    const r = await this._req('/auth/v1/user', { method: 'PUT', body: { password }, token: this.session.access_token });
    if (!r.ok) throw authError(r);
    return true;
  }

  // جلسة جاهزة وصلت من رابط في البريد
  setSessionFromTokens({ access_token, refresh_token, expires_in }) {
    if (!access_token) return null;
    this._storeTokens({ access_token, refresh_token, expires_in: Number(expires_in) || 3600 });
    return this.session;
  }

  async signInWithPassword(email, password) {
    const r = await this._req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    if (!r.ok) throw authError(r);
    this._storeTokens(r.data);
    return this.session;
  }

  async refresh() {
    const rt = this.session?.refresh_token;
    if (!rt) throw new CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
    const r = await this._req('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: rt } });
    if (!r.ok) { this._save(null); throw new CafeError('NO_SESSION', 'انتهت الجلسة. سجّل الدخول من جديد.'); }
    this._storeTokens(r.data);
    return this.session;
  }

  async signOut() {
    const token = this.session?.access_token;
    this._save(null);
    if (token) { try { await this._req('/auth/v1/logout', { method: 'POST', token }); } catch { /* الخروج محليًا كفاية */ } }
  }

  // نداء دالة في قاعدة البيانات. anon=true للدوال المسموحة قبل تسجيل الدخول.
  // ---------- الملفات (Storage) ----------
  // يرفع ملف في المخزن الخاص request-media. المسار يبدأ بمعرّف العضو، وده اللي بتمنعه
  // سياسة التخزين على أي حد يرفع في مجلد غيره.
  async uploadObject(bucket, path, blob, mime) {
    if (!this.session) throw new CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
    if (this.session.expires_at && this.now() > this.session.expires_at - 60000) await this.refresh();
    const res = await this._fetch(this.url + '/storage/v1/object/' + bucket + '/' + encodeURI(path), {
      method: 'POST',
      headers: {
        apikey: this.anonKey,
        Authorization: 'Bearer ' + this.session.access_token,
        'Content-Type': mime || 'application/octet-stream',
        'x-upsert': 'false',
      },
      body: blob,
    });
    if (!res.ok) {
      let msg = 'تعذّر رفع الملف.';
      try { const d = await res.json(); msg = d.message || d.error || msg; } catch { /* تجاهل */ }
      throw new CafeError('UPLOAD_FAIL', msg);
    }
    return true;
  }

  // لينك موقّع مؤقت لقراءة ملف من المخزن الخاص
  async signedUrl(bucket, path, expiresIn = 600) {
    if (!this.session) throw new CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
    const r = await this._req('/storage/v1/object/sign/' + bucket + '/' + encodeURI(path),
      { method: 'POST', body: { expiresIn }, token: this.session.access_token });
    if (!r.ok) throw rpcError(r);
    const rel = r.data && r.data.signedURL;
    return rel ? this.url + '/storage/v1' + rel : null;
  }

  async rpc(fn, args = {}, { anon = false } = {}) {
    if (anon) {
      const r = await this._req('/rest/v1/rpc/' + fn, { method: 'POST', body: args, token: this.anonKey });
      if (!r.ok) throw rpcError(r);
      return r.data;
    }
    if (!this.session) throw new CafeError('NO_SESSION', 'سجّل الدخول أولًا.');
    if (this.session.expires_at && this.now() > this.session.expires_at - 60000) await this.refresh();
    let r = await this._req('/rest/v1/rpc/' + fn, { method: 'POST', body: args, token: this.session.access_token });
    if (r.status === 401) {
      await this.refresh();
      r = await this._req('/rest/v1/rpc/' + fn, { method: 'POST', body: args, token: this.session.access_token });
    }
    if (!r.ok) throw rpcError(r);
    return r.data;
  }
}
