// الواجهة: شاشة الدخول + لوحة الطاولة (طلب، لوحة المهام، طلباتي، مهامي، رصيدي، الإدارة).
import { CONFIG, DAY, CHAT, CHAT_STATUSES, STATUS_LABELS, CafeError, leaderboardRows, rankOf, nextRank, PRICES } from './domain.js';
import { MEDIA, compressImage, audioMime, canRecord } from './media.js';
import { playStep, stopVoice } from './audio.js';
import { VOICES, MENUS, TOUR, staffTitle, line } from './voices.js';
import { cleanEmail } from './supabase.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
const fmt = t => new Date(t).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' });
const $ = id => document.getElementById(id);

export function createUI(backend, hooks) {
  const el = { auth: $('auth'), sheet: $('sheet'), tabs: $('sheetTabs'), body: $('sheetBody'), toast: $('toast'), who: $('sheetWho') };
  let tab = 'order', draft = { text: '', price: PRICES[0].value };
  let chat = null, chatTimer = null;   // الدردشة المفتوحة الآن (طلب واحد)
  let introShown = false;              // صفحة التعريف اتفتحت في الجلسة دي
  let introFor = null;                 // أنهي عضو فتحنا له التعريف (عشان حساب جديد على نفس الجهاز)
  let pendingMedia = { images: [], voice: null };   // مرفقات الطلب الجديد قبل النشر
  let recorder = null;                              // مسجّل الصوت الشغال دلوقتي

  // يبدأ/يوقف تسجيل صوتي، وبيرفض أي حاجة أطول من دقيقة
  async function toggleRec() {
    if (pendingMedia.voice) { pendingMedia.voice = null; render(); return; }
    if (recorder) { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = audioMime();
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      const started = Date.now();
      let stopped = false;
      const stop = () => { if (stopped) return; stopped = true; try { mr.stop(); } catch { /* خلاص */ } };
      mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        recorder = null;
        const durationMs = Math.min(Date.now() - started, MEDIA.MAX_VOICE_MS);
        const blob = new Blob(chunks, { type: mime || 'audio/webm' });
        if (!blob.size) { toast('التسجيل فاضي، جرّب تاني.', true); render(); return; }
        if (blob.size > MEDIA.MAX_BYTES) { toast('التسجيل كبير، جرّب أقصر.', true); render(); return; }
        pendingMedia.voice = { blob, mime: blob.type, durationMs };
        render();
      };
      mr.start();
      recorder = { stop };
      setTimeout(() => { if (recorder) stop(); }, MEDIA.MAX_VOICE_MS);
      toast('بيسجّل... دوس «وقّف التسجيل» لما تخلص.');
      render();
    } catch (e) {
      toast('الميكروفون مش شغال. اسمح للموقع بالتسجيل من إعدادات المتصفح.', true);
    }
  }

  // مرفقات طلب: زر بيجيب اللينكات الموقّعة ويعرض الصور والتسجيل
  function mediaBtn(r) {
    const box = h('div', { class: 'mediabox' });
    return h('div', {},
      h('button', { class: 'btn small ghost', onclick: async () => {
        const list = await run(() => backend.mediaFor(r.id));
        if (!list) return;
        if (!list.length) { box.replaceChildren(note('مفيش مرفقات على الطلب ده.')); return; }
        box.replaceChildren(...list.map(m => m.kind === 'image'
          ? h('a', { href: m.url || '#', target: '_blank', rel: 'noopener' }, h('img', { class: 'thumb', src: m.url || '', alt: 'صورة مرفقة', loading: 'lazy' }))
          : h('audio', { controls: true, preload: 'none', src: m.url || '' })));
      } }, '📎 المرفقات'),
      box);
  }
  let loungeMsgs = [], loungeNode = null, loungeList = null, loungeInput = null, loungeTimer = null, loungeLoading = false;

  function toast(msg, bad = false) { el.toast.textContent = msg; el.toast.className = 'toast show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => el.toast.className = 'toast', 3200); }
  // يشغّل عملية ويعرض نتيجتها. تقبل المتزامن (النسخة المحلية) وغير المتزامن (الخادم).
  const run = (fn, okMsg) => {
    const fail = e => { toast(e instanceof CafeError ? e.message : 'حصلت مشكلة: ' + e.message, true); console.error(e); return false; };
    try {
      const r = fn();
      if (r && typeof r.then === 'function') return r.then(x => { if (okMsg) toast(okMsg); return x == null ? true : x; }, fail);
      if (okMsg) toast(okMsg);
      return r;
    } catch (e) { return fail(e); }
  };

  // ---------- الدخول ----------
  let authMode = 'signin', authError = '', emailError = '';   // signin | signup | reset | pending
  let pendingEmail = '';
  let lastEmail = '';
  // بنحتفظ باللي المستخدم كتبه عشان مايعيدش كتابته لو ظهر خطأ
  let authDraft = { name: '', alias: '', pw: '' };
  const byEmail = () => backend.authKind?.() === 'email';
  // dir=ltr + ممنوع التصحيح التلقائي/التكبير، عشان الكيبورد مايحطش علامات اتجاه جوه البريد
  const appVersion = () => (document.querySelector('meta[name="app-version"]') || {}).content || '؟';
  const emailField = (value = '') => h('input', { type: 'email', placeholder: 'البريد الإلكتروني', autocomplete: 'email', dir: 'ltr', inputmode: 'email', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', value });
  const pwField = (ph, ac = 'current-password') => h('input', { type: 'password', placeholder: ph, autocomplete: ac, dir: 'ltr' });
  const linkBtn = (label, fn) => h('button', { class: 'btn small ghost', onclick: fn }, label);

  function authShell(...kids) {
    return h('div', { class: 'authbox' },
      h('div', { class: 'eyebrow' }, 'INFORMATION CAFÉ'), h('h1', {}, 'مقهى المعلومات'), ...kids);
  }

  // شاشة كلمة مرور جديدة (بعد فتح لينك الاستعادة)
  function newPasswordBox() {
    const pw = pwField('كلمة المرور الجديدة (8 أحرف على الأقل، فيها حرف ورقم)', 'new-password');
    const pw2 = pwField('اكتبها مرة تانية', 'new-password');
    return authShell(
      h('p', { class: 'lead' }, 'اختار كلمة مرور جديدة لحسابك.'),
      pw, pw2,
      h('button', { class: 'btn', onclick: async () => {
        if (pw.value !== pw2.value) return toast('الكلمتين مش زي بعض.', true);
        const ok = await run(() => backend.setNewPassword(pw.value), 'اتغيرت كلمة المرور. أهلاً بيك في المقهى');
        if (ok) renderAuth();
      } }, 'احفظ كلمة المرور'),
      linkBtn('إلغاء', async () => { await run(() => backend.cancelRecovery()); renderAuth(); }),
      h('p', { class: 'hint' }, 'اللينك يشتغل مرة واحدة. لو انتهت صلاحيته، اطلب واحد جديد من «نسيت كلمة المرور».'));
  }

  // بعد التسجيل: بنستنى تأكيد البريد
  function pendingBox() {
    const mail = pendingEmail || lastEmail;
    return authShell(
      h('p', { class: 'lead' }, 'بعتنالك لينك تأكيد على بريدك. افتحه من نفس الجهاز اللي بتسجّل منه، وهتدخل المقهى أوتوماتيك.'),
      h('div', { class: 'answer' }, h('b', {}, mail)),
      linkBtn('ابعته تاني', async () => { await run(() => backend.resendConfirmation(mail), 'بعتناه تاني. راجع بريدك ومجلد الرسائل غير المرغوب فيها'); }),
      linkBtn('رجوع', () => { authMode = 'signin'; renderAuth(); }),
      h('p', { class: 'hint' }, 'لو مفيش رسالة، استنى دقيقة وجرّب «ابعته تاني».'));
  }

  // نسيت كلمة المرور: نطلب البريد ونبعت اللينك
  function resetBox() {
    const mail = emailField(lastEmail);
    return authShell(
      h('p', { class: 'lead' }, 'اكتب بريدك اللي سجّلت بيه، وهنبعتلك لينك تعمل بيه كلمة مرور جديدة.'),
      mail,
      h('button', { class: 'btn', onclick: async () => {
        lastEmail = mail.value.trim();
        const ok = await run(() => backend.requestPasswordReset(lastEmail), 'لو البريد مسجّل عندنا، اللينك في السكة. راجع بريدك.');
        if (ok) { authMode = 'signin'; renderAuth(); }
      } }, 'ابعت لينك الاستعادة'),
      linkBtn('رجوع', () => { authMode = 'signin'; renderAuth(); }));
  }

  function renderAuth() {
    if (backend.notice) {
      toast(backend.notice === 'otp_expired' || backend.notice === 'flow_state_expired' ? 'اللينك انتهت صلاحيته. اطلب لينك جديد.' : 'اللينك مش صالح. اطلب لينك جديد.', true);
      backend.notice = null;
    }
    if (backend.recovery) { el.auth.replaceChildren(newPasswordBox()); return; }
    if (authMode === 'pending') { el.auth.replaceChildren(pendingBox()); return; }
    if (authMode === 'reset') { el.auth.replaceChildren(resetBox()); return; }

    const invite = new URLSearchParams(location.search).get('invite') || '';
    const signup = authMode === 'signup';
    const name = h('input', { placeholder: 'الاسم', autocomplete: 'name', value: authDraft.name });
    const alias = h('input', { placeholder: 'الاسم المستعار (اللي هيظهر في المقهى)', maxlength: 20, autocomplete: 'off', value: authDraft.alias });
    const mail = emailField(lastEmail);
    const pw = pwField(signup ? 'كلمة المرور (8 أحرف على الأقل، فيها حرف ورقم)' : 'كلمة المرور', signup ? 'new-password' : 'current-password');
    pw.value = authDraft.pw;
    const phone = h('input', { placeholder: 'رقم التليفون', inputmode: 'tel', autocomplete: 'tel', value: authDraft.phone || '' });
    const code = h('input', { placeholder: 'رمز الدعوة', value: invite, autocapitalize: 'characters' });
    const go = h('button', { class: 'btn', onclick: async () => {
      if (go.disabled) return;
      authDraft = { name: name.value, alias: alias.value, pw: pw.value, phone: phone.value };
      authError = ''; emailError = '';
      // البريد بيتنضّف هنا كمان: المسافات ومحارف الاتجاه المخفية بتتشال قبل أي إرسال
      const cleaned = cleanEmail(mail.value);
      if (cleaned) mail.value = cleaned;
      lastEmail = byEmail() ? cleaned : '';
      go.disabled = true; const label = go.textContent; go.textContent = 'لحظة…';
      try {
        if (signup) {
          if (String(phone.value || '').replace(/[^0-9]/g, '').length < 8) { authError = 'اكتب رقم تليفون صحيح — مطلوب مع كل حساب.'; go.disabled = false; go.textContent = label; renderAuth(); return; }
          const r = await backend.signUp({ name: name.value, pseudonym: alias.value, email: cleaned, password: pw.value, inviteCode: code.value });
          if (r && r.pending) { pendingEmail = r.email || lastEmail; authDraft = { name: '', alias: '', pw: '', phone: '' }; authMode = 'pending'; renderAuth(); }
          else {
            try { await backend.saveIdentity({ realName: name.value, phone: phone.value, email: cleaned }); }
            catch (e) {
              const m2 = e instanceof CafeError ? e.message : String(e.message || e);
              toast(e && e.code === 'PHONE_TAKEN' ? 'الرقم ده مستخدم في حساب تاني — اكتب رقم تاني من «بطاقتي ← الهوية».' : m2, true);
            }
          }
        } else {
          await backend.signIn(byEmail() ? { email: cleaned, password: pw.value } : { name: name.value, password: pw.value });
        }
      } catch (e) {
        const msg = e instanceof CafeError ? e.message : 'تعذّر: ' + e.message;
        if (e instanceof CafeError && (e.code === 'BAD_EMAIL' || e.code === 'EMAIL_INVALID')) emailError = msg; else authError = msg;
        toast(msg, true);
        renderAuth();
      } finally { go.disabled = false; go.textContent = label; }
    } }, signup ? 'إنشاء حساب' : 'دخول');
    el.auth.replaceChildren(authShell(
      h('p', { class: 'lead' }, 'الدخول بدعوة خاصة فقط. اطلب معلومة من النادل، أو خذ مهمة من اللوحة.'),
      authError ? h('p', { class: 'autherr', role: 'alert' }, authError) : null,
      h('div', { class: 'seg' },
        h('button', { class: authMode === 'signin' ? 'sel' : '', onclick: () => { authMode = 'signin'; authError = ''; renderAuth(); } }, 'لدي حساب'),
        h('button', { class: authMode === 'signup' ? 'sel' : '', onclick: () => { authMode = 'signup'; authError = ''; renderAuth(); } }, 'لدي دعوة')),
      signup ? name : null,
      signup ? alias : null,
      byEmail() ? mail : (signup ? null : name),
      emailError ? h('p', { class: 'autherr', role: 'alert' }, emailError) : null,
      pw,
      signup ? phone : null,
      signup ? code : null,
      go,
      !signup && byEmail() ? linkBtn('نسيت كلمة المرور؟', () => { authMode = 'reset'; renderAuth(); }) : null,
      signup ? h('p', { class: 'hint' }, 'الاسم المستعار هو اللي بيظهر لأعضاء المقهى. اختاره زي ما تحب.') : null,
      h('p', { class: 'hint' }, 'كل عضو يرى ما يخصه فقط.'),
      ));
  }

  // ---------- مكوّنات ----------
  function actionBox(placeholder, label, fn, cls = 'btn small') {
    const ta = h('textarea', { rows: 2, placeholder });
    return h('div', { class: 'abox' }, ta, h('button', { class: cls, onclick: () => fn(ta.value) }, label));
  }
  // مهمة اليوم: مهمة واحدة مختارة من المفتوح، بتتغير كل يوم (نفس الاختيار طول اليوم)
  function dailyTask(board) {
    if (!board || !board.length) return null;
    const sorted = [...board].sort((a, b) => (a.createdAt - b.createdAt) || String(a.id).localeCompare(String(b.id)));
    const day = Math.floor(Date.now() / DAY);
    return sorted[day % sorted.length];
  }

  // ---------- البحث (المرحلة 7) ----------
  // فلترة فورية بالكلمة في لوحة المهام وطلباتي ومهامي. بنخفي الكروت بدل ما نعيد بناء الشاشة،
  // عشان خانة البحث ما تفقدش التركيز وإنت بتكتب.
  let search = '';
  const norm = v => String(v || '').toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

  function searchBox() {
    return h('input', {
      class: 'search', type: 'search', placeholder: 'دوّر بالكلمة…', value: search,
      oninput: e => { search = e.target.value; applyFilter(); },
    });
  }
  function applyFilter() {
    const q = norm(search.trim());
    const items = [...el.body.querySelectorAll('[data-search]')];
    for (const it of items) it.hidden = !!q && !norm(it.getAttribute('data-search')).includes(q);
    const any = items.some(x => !x.hidden);
    const empty = el.body.querySelector('.noresults');
    if (empty) empty.hidden = !(q && items.length && !any);
  }
  const noResults = () => h('p', { class: 'noresults', hidden: true }, 'مفيش نتائج بالكلمة دي.');
  const list = (...kids) => [searchBox(), ...kids, noResults()];

  function card(r, ...extra) {
    return h('div', { class: 'card', 'data-search': r.text },
      h('div', { class: 'cardhead' }, h('span', { class: 'price' }, `${r.price} نقطة`), h('span', { class: 'st st-' + r.status }, STATUS_LABELS[r.status] || r.status)),
      h('p', { class: 'txt' }, r.text), h('div', { class: 'meta' }, fmt(r.createdAt)), ...extra);
  }
  const act = (name, args, ok) => run(() => { backend.act(name, args); }, ok);
  const note = t => h('p', { class: 'note' }, t);

  // ---------- الدردشة الخاصة عبر النادل (المرحلة 1) ----------
  const chatState = () => (backend.chat ? backend.chat() : { unread: 0, threads: [] });
  const threadOf = id => chatState().threads.find(t => t.requestId === id) || null;

  // زر الدردشة على بطاقة طلب أو مهمة (يظهر فقط لما الدردشة تكون مفتوحة)
  function chatBtn(r) {
    if (!CHAT_STATUSES.includes(r.status)) return null;
    const t = threadOf(r.id), n = t ? t.unread : 0;
    return h('button', { class: 'btn small ghost', onclick: () => openChat(r.id) },
      '💬 الدردشة عبر النادل' + (n ? ` (${n})` : ''));
  }

  function openChat(id) {
    chat = { id, other: '', status: null, open: false, messages: [], lastId: 0, loading: true,
      node: null, head: null, list: null, input: null, err: null, errShown: false };
    if (el.sheet.hidden) { el.sheet.hidden = false; hooks.onOpen?.(); }
    render();
    loadChat(true);
    clearInterval(chatTimer);
    chatTimer = setInterval(() => { if (chat) loadChat(false); }, CHAT.POLL_MS);
  }

  function closeChat() {
    clearInterval(chatTimer); chatTimer = null; chat = null;
    Promise.resolve(backend.chatSummary ? backend.chatSummary() : null).then(() => render(), () => render());
  }

  async function loadChat(first) {
    if (!chat) return;
    const id = chat.id;
    try {
      const r = await backend.chatList(id, first ? 0 : chat.lastId);
      if (!chat || chat.id !== id) return;
      chat.other = r.other || chat.other || '';
      chat.status = r.status; chat.open = !!r.open;
      const got = r.messages || [];
      if (first) chat.messages = got; else if (got.length) chat.messages = chat.messages.concat(got);
      for (const m of chat.messages) if (m.id > chat.lastId) chat.lastId = m.id;
      chat.loading = false; chat.err = null;
    } catch (e) { chat.err = e; chat.loading = false; }
    renderChat();
  }

  async function sendChat() {
    if (!chat || !chat.input) return;
    const t = chat.input.value.trim();
    if (!t) return;
    if (t.length > CHAT.MAX_LEN) { toast(`الرسالة أطول من ${CHAT.MAX_LEN} حرفًا.`, true); return; }
    chat.input.value = '';
    try { await backend.chatSend(chat.id, t); await loadChat(false); }
    catch (e) { chat.input.value = t; toast(e instanceof CafeError ? e.message : 'مش عارفين نبعت الرسالة.', true); }
  }

  const bubble = m => h('div', { class: 'bub' + (m.mine ? ' me' : '') },
    h('div', { class: 'bubtxt' }, m.body),
    h('div', { class: 'bubmeta' }, (m.mine ? 'أنا' : (m.pseudonym || chat?.other || 'عضو')) + ' • ' + fmt(m.at)));

  function renderChat() {
    if (!chat) { render(); return; }
    if (!chat.node) {
      const input = h('textarea', { rows: 1, maxlength: CHAT.MAX_LEN, placeholder: 'اكتب رسالتك…' });
      input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
      chat.input = input;
      chat.head = h('div', { class: 'meta' }, '');
      chat.list = h('div', { class: 'chatlist' });
      chat.node = h('div', { class: 'chatwrap' },
        h('div', { class: 'chathead' },
          h('button', { class: 'btn small ghost', onclick: closeChat }, 'رجوع'),
          h('div', {}, h('b', {}, '💬 الدردشة عبر النادل'), chat.head)),
        chat.list,
        h('div', { class: 'chatinput' }, input, h('button', { class: 'btn small', onclick: () => sendChat() }, 'إرسال')),
        h('p', { class: 'hint' }, 'الكلام هنا بينك وبين الطرف التاني بالأسماء المستعارة بس.'));
      el.body.replaceChildren(chat.node);
    }
    chat.head.textContent = (chat.other ? 'مع ' + chat.other : '') + (chat.open ? '' : ' • الدردشة مقفولة');
    chat.list.replaceChildren(...(chat.messages.length ? chat.messages.map(bubble)
      : [note(chat.loading ? 'بنفتح الدردشة…' : 'لسه مفيش رسائل. ابدأ إنت.')]));
    chat.list.scrollTop = chat.list.scrollHeight;
    chat.input.disabled = !chat.open;
    chat.input.placeholder = chat.open ? 'اكتب رسالتك…' : 'الدردشة مقفولة على الطلب ده';
    if (chat.err && !chat.errShown) {
      chat.errShown = true;
      toast(chat.err instanceof CafeError ? chat.err.message : 'مش عارفين نحمّل الدردشة.', true);
    }
  }

  // لوحة الإنجاز (المرحلة 2)
  function rankTab() {
    const rows = leaderboardRows(backend.leaderboard ? backend.leaderboard() : []);
    const out = [h('p', { class: 'hint' }, 'الترتيب على عدد الطلبات اللي حلّها، ونسبة القبول (اللي قبل من اللي سلّم)، والنقاط اللي كسبها من المهام — مش على النقاط لوحدها.')];
    if (!rows.length) { out.push(note('لحظة…')); return out; }
    out.push(h('div', { class: 'rank' }, ...rows.slice(0, 30).map((m, i) => h('div', { class: 'rankrow' + (m.me ? ' me' : '') },
      h('span', { class: 'rankpos' }, i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1)),
      h('div', { class: 'rankinfo' },
        h('b', {}, m.pseudonym + (m.me ? ' (أنت)' : '') + (m.chair ? ' • رئيس المجلس' : '')),
        h('div', { class: 'meta' }, `${rankOf(m.pointsEarned)} • حلّ ${m.solved} • قبول ${m.rate === null ? '—' : m.rate + '%'} • ${m.pointsEarned} نقطة`)),
      h('span', { class: 'rankscore' }, String(Math.round(m.score)))))));
    return out;
  }
  function loadRank() {
    render();
    Promise.resolve(backend.leaderboardRows ? backend.leaderboardRows() : null)
      .then(() => { if (tab === 'rank' && !chat) render(); })
      .catch(e => toast(e instanceof CafeError ? e.message : 'مش عارفين نحمّل لوحة الإنجاز.', true));
  }
  function goTab(id) {
    if (id === 'bets' && !backend.isChair()) id = 'order';
    tab = id;
    // العضو شاف التبويب، فالحاجات اللي فيه بقت مقروءة
    if (id === 'mine') { markSeen('r', backend.view().mine); hooks.onChange?.(); }
    if (id === 'tasks') { markSeen('t', backend.view().tasks); hooks.onChange?.(); }
    clearInterval(chatTimer); chatTimer = null; chat = null;
    clearInterval(loungeTimer); loungeTimer = null;
    clearInterval(privTimer); privTimer = null;
    clearInterval(qaTimer); qaTimer = null;
    // تبويب «النادل يشرح» بيعرض خطوات سالم نفسه (قبل كده كان بيعيد تشغيل الترحيب
    // وبيفتح لستة نور، فاسمه ما كانش بيوصف اللي بيحصل)
    if (id === 'intro') { render(); return; }
    if (id === 'rank') return loadRank();
    if (id === 'lounge') {
      loungeNode = null; loungeMsgs = []; loungeLoading = true;
      render();
      loadLounge();
      loungeTimer = setInterval(() => { if (!document.hidden) loadLounge(); }, 6000);
      return;
    }
    if (id === 'qa') {
      loadQa();
      qaTimer = setInterval(() => { if (!document.hidden) loadQa(true); }, 25000);
      return;
    }
    if (id === 'private') { privOpenId = privOpenNext; privOpenNext = null; render(); loadPrivate(); privTimer = setInterval(() => { if (!document.hidden) loadPrivate(true); }, 8000); return; }
    render();
  }

  // ---------- الدردشة الخاصة: جروبات بيعملها الأعضاء بنفسهم ----------
  // قواعد أحمد: أي عدد أعضاء، مفيش انتهاء إلا بالقفل، اللي بيتبعتله دعوة يقدر يرفض،
  // والمدير بيقرا كل دردشة — ونور بتقول ده بصراحة أول ما الدردشة تتفتح.
  let priv = null, privOpenId = null, privOpenNext = null, privMembers = null, privTimer = null, privTitle = '', privBusy = false;
  async function loadPrivate(quiet = false) {
    if (!backend.privateView) { priv = { chats: [], invites: 0, unavailable: true }; render(); return; }
    try { priv = await backend.privateView(); }
    catch (e) { if (!quiet) toast(e instanceof CafeError ? e.message : 'مش عارفين نحمّل الدردشات.', true); priv = priv || { chats: [], invites: 0 }; }
    render();
  }
  async function ensureMembers() {
    if (privMembers || !backend.membersList) return;
    try { privMembers = (await backend.membersList()) || []; } catch { privMembers = []; }
  }
  async function createPrivate(title, ids) {
    if (privBusy) return;
    privBusy = true;
    try {
      await backend.privateCreate(String(title).trim(), ids);
      privTitle = '';
      toast('الدردشة اتعملت، والدعوات وصلت.');
      await loadPrivate();
    } catch (e) { toast(e instanceof CafeError ? e.message : 'مش عارفين نعمل الدردشة.', true); }
    finally { privBusy = false; }
  }
  async function privateReply(id, answer) {
    try {
      await backend.privateReply(id, answer);
      toast(answer === 'join' ? 'دخلت الدردشة.' : 'رفضت الدعوة، وصاحبها هيعرف إنها اترفضت.');
      await loadPrivate();
    } catch (e) { toast(e instanceof CafeError ? e.message : 'مش عارفين نرد.', true); }
  }
  async function privateSend(id, text) {
    const body = String(text || '').trim();
    if (!body) return;
    try { await backend.privateSend(id, body); await loadPrivate(true); }
    catch (e) { toast(e instanceof CafeError ? e.message : 'مش عارفين نبعت.', true); }
  }
  async function privateClose(id) {
    try { await backend.privateClose(id); toast('الدردشة اتقفلت.'); await loadPrivate(); }
    catch (e) { toast(e instanceof CafeError ? e.message : 'مش عارفين نقفل.', true); }
  }
  function privateThread(c) {
    const input = h('textarea', { rows: 1, maxlength: 400, placeholder: c.closed ? 'الدردشة مقفولة.' : 'اكتب رسالتك…', disabled: c.closed });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!c.closed) { privateSend(c.id, input.value); input.value = ''; } } });
    const msgs = c.messages.map(m => h('div', { class: 'bub' + (m.mine ? ' me' : '') },
      h('div', { class: 'bubtxt' }, m.body),
      h('div', { class: 'bubmeta' }, (m.mine ? 'أنا' : m.alias) + ' • ' + fmt(m.at))));
    return h('div', { class: 'chatwrap' },
      h('div', { class: 'chatlist' }, ...(msgs.length ? msgs : [note('لسه مفيش رسائل. ابدأ إنت.')])),
      h('div', { class: 'chatinput' }, input,
        h('button', { class: 'btn small', onclick: () => { if (!c.closed) { privateSend(c.id, input.value); input.value = ''; } } }, 'إرسال')),
      (c.mine || backend.isChair()) && !c.closed ? h('button', { class: 'btn small ghost', onclick: () => privateClose(c.id) }, 'اقفل الدردشة') : null);
  }
  function privateTab() {
    if (!priv) { loadPrivate(); return [note('لحظة…')]; }
    const out = [h('p', { class: 'hint' }, line('waitress', 'managerReads'))];
    const invites = priv.chats.filter(c => !c.closed && c.members.some(m => m.me && m.status === 'invited'));
    if (invites.length) {
      out.push(h('h3', {}, 'دعوات مستنياك (' + invites.length + ')'));
      for (const c of invites) out.push(h('div', { class: 'cardrow' },
        h('div', {}, h('b', {}, c.title), h('div', { class: 'meta' }, 'من ' + c.creatorAlias)),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: () => privateReply(c.id, 'join') }, 'قبول'),
          h('button', { class: 'btn small ghost', onclick: () => privateReply(c.id, 'refuse') }, 'رفض'))));
    }
    out.push(h('h3', {}, 'دردشة جديدة'));
    if (!privMembers) { ensureMembers().then(() => render()); out.push(note('لحظة…')); }
    else if (!privMembers.length) out.push(note('مفيش أعضاء تانيين في المقهى لسه.'));
    else {
      const boxes = privMembers.map(m => { const cb = h('input', { type: 'checkbox', value: m.id }); return { m, cb, node: h('label', { class: 'pick' }, cb, h('span', {}, m.alias)) }; });
      out.push(h('div', { class: 'newchat' },
        h('input', { placeholder: 'اسم الدردشة', maxlength: 60, value: privTitle, oninput: e => privTitle = e.target.value }),
        h('div', { class: 'picks' }, ...boxes.map(b => b.node)),
        h('button', { class: 'btn small', onclick: () => {
          const ids = boxes.filter(b => b.cb.checked).map(b => b.m.id);
          if (!ids.length) return toast('اختار عضو واحد على الأقل.', true);
          if (!String(privTitle).trim()) return toast('اكتب اسم للدردشة.', true);
          createPrivate(privTitle, ids);
        } }, 'اعمل الدردشة')));
    }
    const joined = priv.chats.filter(c => c.mine || c.members.some(m => m.me && m.status === 'joined'));
    out.push(h('h3', {}, 'دردشاتي'));
    if (!joined.length) out.push(note('لسه مفيش دردشات. اعمل واحدة واختار اللي تحب تكلمه.'));
    for (const c of joined) {
      const open = privOpenId === c.id;
      out.push(h('div', { class: 'cardrow' + (open ? ' open' : '') },
        h('div', { class: 'pickhead', onclick: () => { privOpenId = open ? null : c.id; if (!open && backend.privateRead) backend.privateRead(c.id).catch(() => {}); render(); } },
          h('b', {}, c.title + (c.closed ? ' (مقفولة)' : '')),
          h('div', { class: 'meta' }, 'الأعضاء: ' + c.members.filter(m => m.status !== 'refused').map(m => m.alias).join('، ')
            + (c.members.some(m => m.status === 'refused') ? ' • فيه واحد رفض' : '')
            + (c.members.some(m => m.status === 'invited') ? ' • فيه دعوة معلّقة' : '')
            + (c.unread ? ' • ' + c.unread + ' جديد' : '')),
          ...(c.messages.length ? [h('div', { class: 'meta' }, 'آخر رسالة: ' + String(c.messages[c.messages.length - 1].body).slice(0, 50))] : [])),
        open ? privateThread(c) : null));
    }
    return out;
  }

  // ---------- الدردشة العامة (المرحلة 3) ----------
  const bubbleLounge = m => h('div', { class: 'bub' + (m.mine ? ' me' : '') },
    h('div', { class: 'bubtxt' }, m.body),
    h('div', { class: 'bubmeta' }, (m.mine ? 'أنا' : (m.pseudonym || 'عضو')) + (m.chair ? ' • رئيس المجلس' : '') + ' • ' + fmt(m.at)),
    (backend.isChair() && !m.mine) ? h('button', { class: 'del', title: 'حذف الرسالة', onclick: () => deleteLounge(m.id) }, '✕') : null);

  function loungeView() {
    if (!loungeNode) {
      loungeList = h('div', { class: 'chatlist lounge' });
      const input = h('textarea', { rows: 1, maxlength: 300, placeholder: 'اكتب في المقهى…' });
      input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendLounge(); } });
      loungeInput = input;
      loungeNode = h('div', { class: 'chatwrap' },
        h('p', { class: 'hint' }, 'دردشة عامة لأعضاء المقهى. الأسماء المستعارة فقط، ٣٠٠ حرف للرسالة، و٣ ثواني بين الرسالة والتانية.'),
        loungeList,
        h('div', { class: 'chatinput' }, input, h('button', { class: 'btn small', onclick: () => sendLounge() }, 'إرسال')));
    }
    paintLounge();
    return loungeNode;
  }
  function paintLounge() {
    if (!loungeList) return;
    loungeList.replaceChildren(...(loungeMsgs.length ? loungeMsgs.map(bubbleLounge)
      : [note(loungeLoading ? 'بنفتح المقهى…' : 'لسه مفيش كلام في المقهى. ابدأ إنت.')]));
    loungeList.scrollTop = loungeList.scrollHeight;
  }
  async function loadLounge() {
    try { const r = await backend.loadLounge(); loungeMsgs = (r && r.messages) || []; }
    catch (e) { if (!loungeMsgs.length) toast(e instanceof CafeError ? e.message : 'مش عارفين نفتح الدردشة العامة.', true); }
    loungeLoading = false;
    paintLounge();
  }
  async function sendLounge() {
    if (!loungeInput) return;
    const t = loungeInput.value.trim();
    if (!t) return;
    if (t.length > 300) { toast('الرسالة أطول من 300 حرف.', true); return; }
    loungeInput.value = '';
    try { await backend.loungeSend(t); await loadLounge(); }
    catch (e) { loungeInput.value = t; toast(e instanceof CafeError ? e.message : 'مش عارفين نبعت الرسالة.', true); }
  }
  async function deleteLounge(id) {
    try { await backend.loungeDelete(id); await loadLounge(); toast('اتحذفت الرسالة'); }
    catch (e) { toast(e instanceof CafeError ? e.message : 'مش عارفين نحذف.', true); }
  }

  // ---------- بطاقة العضوية (المرحلة 4) ----------
  const fmtDate = t => new Date(t).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });

  function cardTab() {
    const me = backend.me();
    const alias = me.pseudonym || me.name;
    // الرتبة لوحدها هي اللي بتتكتب: «عضو» أو «عضو جديد» أو «من أهل المكان» —
    // والدور يظهر بس لو هو مش الرتبة (رئيس المجلس)
    const rank = backend.rank ? backend.rank() : '';
    const role = me.role === 'chair' ? 'رئيس المجلس' : '';
    const roleLine = [role, rank].filter(Boolean).join(' • ');
    const pts = backend.points();
    const nr = nextRank(backend.stats && typeof backend.stats.earned === 'number' ? backend.stats.earned : 0);
    const cardEl = h('div', { class: 'mcard' },
      h('div', {}, h('div', { class: 'mcard-eyebrow' }, 'INFORMATION CAFÉ'), h('div', { class: 'mcard-title' }, 'مقهى المعلومات')),
      h('div', {}, h('div', { class: 'mcard-alias' }, alias), h('div', { class: 'mcard-role' }, roleLine)),
      h('div', { class: 'mcard-row' },
        h('div', {}, h('span', { class: 'k' }, 'النقاط'), h('b', {}, String(pts))),
        h('div', {}, h('span', { class: 'k' }, 'عضو من'), h('b', {}, fmtDate(me.createdAt)))));
    return [cardEl,
      h('button', { class: 'btn', onclick: () => downloadCard({ alias, role: roleLine, pts, joined: me.createdAt }) }, 'حمّل البطاقة'),
      nr ? h('p', { class: 'hint' }, `فاضل ${nr.at - ((backend.stats && backend.stats.earned) || 0)} نقطة كسبانة وتوصل رتبة «${nr.label}».`) : null,
      h('p', { class: 'hint' }, 'تنزل صورة PNG على جهازك وتقدر تبعتها بنفسك. البطاقة فيها اسمك المستعار ورتبتك ونقاطك وتاريخ انضمامك — مش اسمك الحقيقي.')];
  }

  // رسم البطاقة على canvas بنفس شكل الموقع، وتنزيلها PNG (بلا خادم وبلا بريد)
  function drawCard({ alias, role, pts, joined }) {
    const W = 1080, H = 640;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const rr = (x, y, w, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#2a1a10'); grad.addColorStop(1, '#120b08');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,207,138,.06)'; g.lineWidth = 2;
    for (let i = -H; i < W; i += 36) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + H, H); g.stroke(); }
    g.strokeStyle = '#ffcf8a'; g.lineWidth = 7; rr(24, 24, W - 48, H - 48, 36); g.stroke();
    g.strokeStyle = 'rgba(255,207,138,.35)'; g.lineWidth = 2; rr(44, 44, W - 88, H - 88, 28); g.stroke();

    g.textAlign = 'left'; g.fillStyle = '#b49c84';
    g.font = '500 26px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText('I N F O R M A T I O N   C A F É', 90, 132);

    g.direction = 'rtl'; g.textAlign = 'right';
    g.fillStyle = '#ffcf8a'; g.font = '800 62px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText('مقهى المعلومات', W - 90, 215);

    g.fillStyle = '#f3e6d3'; g.font = '800 84px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    const aliasText = String(alias).length > 22 ? String(alias).slice(0, 21) + '…' : String(alias);
    g.fillText(aliasText, W - 90, 360);

    g.fillStyle = '#b49c84'; g.font = '600 30px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText(role, W - 90, 415);

    g.strokeStyle = 'rgba(255,207,138,.25)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(90, 470); g.lineTo(W - 90, 470); g.stroke();

    g.textAlign = 'right'; g.fillStyle = '#b49c84';
    g.font = '500 26px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText('النقاط', W - 90, 520);
    g.fillText('عضو من', 90 + 300, 520);
    g.textAlign = 'right'; g.fillStyle = '#ffcf8a';
    g.font = '800 40px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText(String(pts), W - 90, 570);
    g.textAlign = 'left'; g.fillStyle = '#f3e6d3';
    g.font = '700 34px system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';
    g.fillText(fmtDate(joined), 90, 570);

    return c;
  }

  function downloadCard(info) {
    try {
      const c = drawCard(info);
      c.toBlob(blob => {
        if (!blob) { toast('مش عارفين نجهّز الصورة.', true); return; }
        const url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: 'maqha-card.png' });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        toast('نزلت البطاقة. لو مش لاقيها، اضغط مطولًا على الصورة واحفظها.');
      }, 'image/png');
    } catch (e) { toast('مش عارفين نجهّز الصورة.', true); console.error(e); }
  }

  // محادثاتي (من النادل)
  function chatsTab() {
    const th = chatState();
    if (!th.threads.length) return [note('مفيش محادثات لسه. لما عضو ياخد طلبك أو تاخد إنت طلب، النادل يفتح لك دردشة معاه.')];
    return th.threads.map(t => h('div', { class: 'card thread', onclick: () => openChat(t.requestId) },
      h('div', { class: 'cardhead' }, h('b', {}, t.other || 'عضو'), t.unread ? h('i', { class: 'badge' }, t.unread) : null),
      h('p', { class: 'txt' }, t.lastBody || 'لسه مفيش رسائل — ابدأ الكلام'),
      h('div', { class: 'meta' }, (t.mine ? 'طلبك: ' : 'مهمتك: ') + t.text)));
  }

  function mineCard(r) {
    const x = [];
    if (r.answer && ['delivered', 'accepted', 'disputed', 'final', 'resolved', 'rejected'].includes(r.status)) x.push(h('div', { class: 'answer' }, h('b', {}, 'الإجابة: '), r.answer));
    if (r.status === 'open') x.push(h('button', { class: 'btn small ghost', onclick: () => act('cancelRequest', { id: r.id }, 'أُلغي الطلب ورجعت نقاطك') }, 'إلغاء الطلب'));
    if (r.status === 'claimed') x.push(note('فيه عضو أخد طلبك وبيجهّز الإجابة.'));
    if (r.status === 'delivered') {
      x.push(note(`قرّر خلال ${CONFIG.DECISION_DAYS} أيام من ${fmt(r.deliveredAt)}، وبعدها بتتقبل لوحدها.`),
        h('button', { class: 'btn small', onclick: () => act('acceptAnswer', { id: r.id }, 'قبلت الإجابة') }, 'قبول الإجابة'),
        actionBox('سبب الرفض (إلزامي)', 'رفض', t => act('rejectAnswer', { id: r.id, reason: t }, 'رُفضت الإجابة'), 'btn small danger'));
    }
    if (r.status === 'accepted') {
      const end = r.acceptedAt + CONFIG.DISPUTE_WINDOW_DAYS * DAY;
      x.push(note(`النقاط محجوزة لحد ${fmt(end)}. لو الإجابة غلط، بلّغني قبل الموعد ده.`), actionBox('لماذا الإجابة غلط؟', 'إبلاغ: الإجابة غلط', t => act('reportWrong', { id: r.id, reason: t }, 'فُتح نزاع'), 'btn small danger'));
    }
    if (r.status === 'rejected') x.push(note('رفضت الإجابة. لصاحبها مهلة يعترض، وبعدها الطلب يرجع مفتوح.'));
    if (r.status === 'disputed') x.push(note('فيه نزاع. النقاط متجمّدة لحد ما رئيس المجلس يقرر.'), meetingLine(r));
    if (r.status === 'resolved' && r.ruling) x.push(note(rulingText(r.ruling)));
    if (r.status === 'final') x.push(note('خلاص، النقاط راحت لمقدّم الإجابة.'));
    x.push(mediaBtn(r));
    const cb = chatBtn(r); if (cb) x.push(cb);
    return card(r, ...x);
  }
  const rulingText = g => g.outcome === 'solver' ? `حُكم لمقدم الإجابة: حصل على ${g.net} نقطة وخُصم ${g.fee} للموقع.` : g.outcome === 'requester' ? 'حُكم لصاحب الطلب: رجعت له كل النقاط.' : `قرار بالتقسيم: لمقدم الإجابة ${g.net} (خُصم ${g.fee} للموقع)، ولصاحب الطلب ${g.back}.`;
  const meetingLine = r => r.meeting ? note(`موعد الاجتماع: ${fmt(r.meeting.at)} — بيحضره صاحب الطلب ومقدّم الإجابة ورئيس المجلس.`) : note('مستنيين تحديد موعد الاجتماع.');
  function taskCard(r) {
    const x = [];
    if (r.status === 'claimed') x.push(actionBox('اكتب الإجابة هنا', 'تسليم الإجابة عبر النادل', t => act('deliverAnswer', { id: r.id, text: t }, 'سُلّمت الإجابة'), 'btn small'),
      h('button', { class: 'btn small ghost', onclick: () => act('releaseClaim', { id: r.id }, 'تخلّيت عن الطلب') }, 'التخلي عن الطلب'));
    if (r.status === 'delivered') x.push(h('div', { class: 'answer' }, h('b', {}, 'إجابتك: '), r.answer), note('مستنية قرار صاحب الطلب.'));
    if (r.status === 'accepted') x.push(h('div', { class: 'answer' }, r.answer), note(`قبلت. النقاط بتتصرف بعد ${fmt(r.acceptedAt + CONFIG.DISPUTE_WINDOW_DAYS * DAY)} إلا لو بلّغت إن فيها غلط.`));
    if (r.status === 'rejected') x.push(h('div', { class: 'answer' }, h('b', {}, 'سبب الرفض: '), r.rejectReason),
      h('button', { class: 'btn small ghost', onclick: () => act('acceptRejection', { id: r.id }, 'أُعيد فتح الطلب') }, 'أقبل الرفض'),
      actionBox('لماذا تعترض؟', 'اعتراض (يذهب لرئيس المجلس)', t => act('objectToRejection', { id: r.id, reason: t }, 'فُتح نزاع'), 'btn small danger'));
    if (r.status === 'disputed') x.push(note('فيه نزاع. النقاط متجمّدة لحد ما رئيس المجلس يقرر.'), meetingLine(r));
    if (r.status === 'resolved' && r.ruling) x.push(note(rulingText(r.ruling)));
    if (r.status === 'final') x.push(note('خلاص، النقاط وصلتلك.'));
    x.push(mediaBtn(r));
    const cb = chatBtn(r); if (cb) x.push(cb);
    return card(r, ...x);
  }

  // ---------- التبويبات ----------
  // اللي العضو كسبه فعلاً (مش رصيده الحالي) — الأساس للرتبة ولخط البداية
  const earnedOf = () => {
    const st = backend.stats;
    if (st && typeof st.earned === 'number') return st.earned;
    if (typeof backend.earned === 'function') return backend.earned();
    const v = backend.view();
    return (v && typeof v.earned === 'number') ? v.earned : 0;
  };

  // سطر البداية للعضو الجديد (قرار أحمد): من صفر، أول مهمة هي البوابة
  function onboarding() {
    if (earnedOf() > 0) return null;
    const open = backend.view().board.length;
    return h('div', { class: 'onb' },
      h('p', {}, 'خد مهمة صغيرة، خد 5 نقاط، وبعدها تقدر تطلب.'),
      h('button', {
        class: 'btn small', onclick: () => {
          if (tab !== 'board') { goTab('board'); return; }
          if (!open) toast('مفيش مهام مفتوحة دلوقتي، استنى شوية');
          el.body.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 'خد مهمة'));
  }

  // ---------- إشعارات داخل الموقع (المرحلة 6) ----------
  // بنقارن حالة كل طلب بحالته اللي العضو شافها آخر مرة، والباج بيظهر على التبويب.
  // مفيش طلبات شبكة زيادة: بنستخدم نفس التحديث الدوري اللي الموقع بيعمله أصلاً.
  const SEEN_KEY = 'info_cafe_seen_v1';
  let seen = null;                 // { r: {requestId: status}, t: {requestId: status} }
  const loadSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch { return null; } };
  const saveSeen = () => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* التخزين غير متاح */ } };

  // عدّاد «جديد» لكل تبويب: إجابة وصلت لطلب ليّا، أو صاحب الطلب قبل إجابتي
  function newCounts(v) {
    if (!seen) {
      // أول مرة: نسجّل الحالة الحالية من غير ما نعلّم حاجة كإنها جديدة
      seen = { r: {}, t: {} };
      for (const r of v.mine) seen.r[r.id] = r.status;
      for (const r of v.tasks) seen.t[r.id] = r.status;
      saveSeen();
      return { mine: 0, tasks: 0 };
    }
    let mine = 0, tasks = 0;
    for (const r of v.mine) if (r.status === 'delivered' && seen.r[r.id] !== 'delivered') mine++;
    for (const r of v.tasks) if (r.status === 'accepted' && seen.t[r.id] !== 'accepted') tasks++;
    return { mine, tasks };
  }
  function markSeen(kind, list) {
    if (!seen) seen = loadSeen() || { r: {}, t: {} };
    seen.r = seen.r || {}; seen.t = seen.t || {};
    for (const r of list || []) seen[kind][r.id] = r.status;
    saveSeen();
  }

  const TABS = [['order', 'طلب جديد'], ['intro', '📖 النادل يشرح'], ['board', 'لوحة المهام'], ['qa', '❓ الأسئلة'], ['mine', 'طلباتي'], ['tasks', 'مهامي'], ['chats', '💬 الدردشة'], ['rank', '🏆 الإنجاز'], ['lounge', '🗣️ الدردشة العامة'], ['private', '🔒 دردشة خاصة'], ['card', '🪪 بطاقتي'], ['mission', '🔒 مهمتي'], ['bets', '⚖️ الرهانات'], ['identity', '🔐 الهوية'], ['pass', '🔑 كلمة المرور'], ['wallet', 'رصيدي']];
  function render() {
    if (el.sheet.hidden || !backend.me()) return;
    if (chat) return renderChat();
    const v = backend.view();
    const chairNow = !!backend.isChair();
    // «الرهانات» لسه مش قابلة للاستخدام لعضو عادي (مفيش رهانات مفتوحة، والعضو الجديد من صفر)
    // فبتظهر لرئيس المجلس بس لحد ما تتبني للكل — الحاجة الناقصة أوضح من الحاجة الميتة.
    let tabs = chairNow ? [...TABS, ['admin', 'الإدارة']] : TABS.filter(([id]) => id !== 'bets');
    if (!chairNow && tab === 'bets') tab = 'order';
    // الباب اللي مش متاح ما يظهرش أصلًا (مش تبويب فاضي بيقول «مش متاحة»)
    if (priv && priv.unavailable) {
      tabs = tabs.filter(([id]) => id !== 'private');
      if (tab === 'private') tab = 'order';
    }
    el.who.textContent = `${backend.me().pseudonym || backend.me().name} • ${backend.points()} نقطة`;
    seen = seen || loadSeen();
    const nn = newCounts(v);
    const countOf = { mine: nn.mine, tasks: nn.tasks };
    el.tabs.replaceChildren(...tabs.map(([id, t]) => h('button', { class: 'tab' + (tab === id ? ' sel' : ''), onclick: () => goTab(id) }, t + (countOf[id] ? ` (${countOf[id]})` : ''),
      id === 'board' && v.board.length ? h('i', { class: 'badge' }, v.board.length) : null,
      id === 'chats' && chatState().unread ? h('i', { class: 'badge' }, chatState().unread) : null,
      id === 'private' && priv && priv.invites ? h('i', { class: 'badge' }, priv.invites) : null,
      id === 'admin' && v.disputes.length ? h('i', { class: 'badge' }, v.disputes.length) : null)));
    const dailyCard = () => {
      if (!dailyState) return null;
      return h('div', { class: 'daily' },
        h('div', { class: 'daily-tag' }, '☀️ مهمة اليوم'),
        h('p', { class: 'txt' }, dailyState.text),
        h('div', { class: 'daily-row' },
          h('span', { class: 'price' }, `${dailyState.points} نقطة`),
          dailyState.mine
            ? h('span', { class: 'meta' }, 'خلصتها النهارده ✓')
            : h('button', { class: 'btn small', onclick: async (e) => {
                const btn = e && e.currentTarget;
                if (btn) { if (btn.disabled) return; btn.disabled = true; btn.textContent = 'لحظة…'; }
                await run(async () => {
                  const r = await backend.dailyClaim();
                  dailyState = await backend.dailyToday();
                  toast('خلصت مهمة اليوم — خدت ' + ((r && r.points) || 0) + ' نقطة');
                }, 'اتسجلت مهمة اليوم');
                refreshDaily(); render();
              } }, 'خلصتها')));
    };
    const body = { order: () => orderTab(), board: () => {
        if (!v.board.length) return [dailyCard(), note('مفيش طلبات مفتوحة دلوقتي.')].filter(Boolean);
        const claim = r => h('button', { class: 'btn small', onclick: () => act('claimRequest', { id: r.id }, 'أخذت الطلب — تجده في «مهامي»') }, 'أخذ الطلب');
        const top = dailyTask(v.board);
        const rest = v.board.filter(r => !top || r.id !== top.id);
        return list(
          dailyCard(),
          h('div', { class: 'daily', 'data-search': top.text },
            h('div', { class: 'daily-tag' }, '⭐ مهمة مقترحة'),
            h('p', { class: 'txt' }, top.text),
            h('div', { class: 'daily-row' },
              h('span', { class: 'price' }, `${top.price} نقطة`),
              h('button', { class: 'btn small', onclick: () => act('claimRequest', { id: top.id }, 'أخذت الطلب من اللوحة — تجده في «مهامي»') }, 'خد المهمة'))),
          rest.length ? h('h3', {}, 'باقي المهام') : null,
          ...rest.map(r => card(r, claim(r))),
        );
      },
      mine: () => v.mine.length ? list(...v.mine.map(mineCard)) : [note('لسه ما طلبتش حاجة.')], tasks: () => v.tasks.length ? list(...v.tasks.map(taskCard)) : [note('لسه ما خدتش مهمة. افتح «لوحة المهام» وخد واحدة.')],
      wallet: () => walletTab(v), qa: () => qaTab(), chats: () => chatsTab(), rank: () => rankTab(), lounge: () => [loungeView()], private: () => privateTab(), card: () => cardTab(), identity: () => identityTab(), bets: () => betsTab(), mission: () => missionTab(), intro: () => [introTab()], pass: () => passwordTab(), admin: () => adminTab(v) }[tab]();
    const onb = (tab === 'order' || tab === 'board') ? onboarding() : null;
    el.body.replaceChildren(...[onb, body].flat().filter(x => x !== null && x !== undefined));
    applyFilter();   // لو فيه كلمة بحث مكتوبة، تفضل شغالة بعد أي تحديث للشاشة
    // خلّي التبويب المختار ظاهر في شريط التبويبات (على الموبايل الشريط بيتزحلق)
    const sel = el.tabs.querySelector('.tab.sel');
    if (sel) el.tabs.scrollLeft = Math.max(0, sel.offsetLeft - 48);
  }
  // ---------- تعريف من النادل (فقاعات كلام + صوت) ----------
  // النادل هو اللي بيشرح المكان، خطوة خطوة، واللاعب بيدوس «التالي».
  // الصوت بيتشغّل بعد الدوسة بس (سياسة المتصفحات)، ولو ملف الصوت مش موجود بنكمل بهدوء.
  const INTRO_KEY = 'info_cafe_intro_seen_v1';
  const introSeen = () => { try { return localStorage.getItem(INTRO_KEY) === '1'; } catch { return true; } };
  const markIntroSeen = () => { try { localStorage.setItem(INTRO_KEY, '1'); } catch { /* التخزين غير متاح */ } };

  // اسم العضو المستعار من البروفايل؛ لو لسه مفيش، صيغة عامة
  const meName = () => { const m = backend.me(); return String((m && (m.pseudonym || m.name)) || '').trim(); };
  const stepText = i => WAITER_STEPS[i] || '';
  const menuText = () => line('waiter', 'menu', { name: meName() || 'عضو' });

  // شرح المكان: كلام سالم هو، بالفصحى زي باقي سطوره في voices.js — مش عامية.
  // شرح الموسم الأول: ست خطوات قصيرة تُقرأ في أقل من ٣٠ ثانية (طلب أحمد ٢٠٢٦-١٢-١٣).
  // المهام الست والقاعدتين والدعوة — كلها في نفس فقاعة النادل، مفيش شاشة زيادة.
  const WAITER_STEPS = [
    'أهلًا بك في مقهى المعلومات. أنا سالم، وسأشرح لك المكان.',
    'هنا يُطلب العلم بالنقاط: عضو يسأل، وآخرون يجيبون، وكل إجابة تُقبل تُكتب لك فيها نقاط.',
    'والنقاط ست: أول إجابة على سؤال جديد عشرة، وأفضل إجابة خمسة عشر، وسؤال جاءته ثلاث إجابات خمسة لصاحبه، وتصحيح معلومة بمصدر ثلاثون، ودعوة ناجحة عشرة، وتحدي الأسبوع خمسون واسم الفائز على واجهة المقهى.',
    'وشرطان: إجابة أقل من عشرين كلمة لا تُقبل، والمرء لا يجيب مرتين على السؤال نفسه.',
    'والدخول بالدعوة، ولكل عضو أن يدعو من يعرف. وإذا أجاب مدعوك أول إجابة أخذت عشر نقاط.',
    'ابدأ بسؤال أو إجابة، واسمك المستعار هو ما يراه الناس. الباب مفتوح.',
  ];
  const MUTE_KEY = 'info_cafe_mute_v1';
  const isMuted = () => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } };
  const setMuted = v => { try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* التخزين غير متاح */ } };
  // قائمة النادل: كل المداخل من عنده، والشريط الجانبي مش هو المدخل

  let wMode = 'service';
  let tourStep = 0;          // خطوة جولة التعريف (TOUR)
  let wWho = 'waiter';      // مين اللي بيتكلم في الفقاعة: waiter / waitress / manager
  let svcKey = '';          // البند المختار من لستة الشخصية
  let introStarted = false;
  let waiterStep = -1;
  let wBubble = null, bubBody = null, bubRow = null, bubWho = null;
  let greetName = '';   // آخر اسم ظهر في الترحيب — بنعيد الرسم لو الاسم المستعار وصل بعد كده

  // ===== الأسئلة والجوائز: ست مهام بتتحسب في الداتابيز مش في المتصفح =====
  let qaData = null, qaWeek = null, qaErr = null, qaAskDraft = '', qaWeeklyDraft = '', qaTimer = null;

  // quiet = تحديث في الخلفية: ما نعيدش رسم الشاشة لو العضو بيكتب إجابة
  async function loadQa(quiet = false) {
    if (!quiet) render();
    try {
      const [ls, wk] = await Promise.all([backend.qaList(), backend.qaWeekly()]);
      qaData = Array.isArray(ls) ? ls : [];
      qaWeek = wk || {};
      qaErr = null;
    } catch (e) {
      if (!quiet) { qaErr = e instanceof CafeError ? e.message : 'مش عارفين نحمّل الأسئلة. جرّب تاني.'; qaData = null; }
    }
    const a = document.activeElement;
    const typing = a && el.body.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName);
    if (!typing) render();
  }

  // شريط تحدي الأسبوع على شاشة المقهى: الفايز اسمه ظاهر للكل
  async function refreshWeekly() {
    const chip = document.getElementById('weekly');
    if (!chip) return;
    if (!backend.me()) { chip.hidden = true; return; }
    let wk = null;
    try { wk = await backend.qaWeekly(); } catch { wk = null; }
    qaWeek = wk || qaWeek;
    const open = wk && wk.open, last = wk && wk.last;
    if (!open && !last) { chip.hidden = true; return; }
    chip.hidden = false;
    const t = open ? String(open.text || '') : '';
    chip.textContent = open
      ? `🏆 تحدي الأسبوع (+${open.points}): ${t.length > 46 ? t.slice(0, 46) + '…' : t}`
      : `🏆 تحدي الأسبوع: آخر فايز ${last.winner}`;
  }
  document.addEventListener('click', e => {
    const chip = e.target.closest && e.target.closest('#weekly');
    if (!chip) return;
    api.open('qa');
  });

  const safeUrl = u => (/^https?:\/\/[^\s]+$/i.test(String(u || '')) ? String(u) : null);

  function qaAnswerRow(q, a) {
    const accept = q.canAccept && !q.acceptedAnswerId
      ? h('button', { class: 'btn small', onclick: async () => {
          const ok = await run(() => backend.qaAccept(a.id), 'اخترت الإجابة المقبولة');
          if (ok) { loadQa(); refreshWeekly(); }
        } }, 'دي أفضل إجابة')
      : null;
    const pick = backend.isChair() && q.weekly && !q.acceptedAnswerId
      ? h('button', { class: 'btn small gold', onclick: async () => {
          const ok = await run(() => backend.qaWeeklyPick(a.id), 'اتعلن الفايز');
          if (ok) { loadQa(); refreshWeekly(); }
        } }, 'اختار الفايز')
      : null;
    const src = safeUrl(a.source);
    return h('div', { class: 'qa-a' + (a.accepted ? ' ok' : '') },
      h('div', { class: 'qa-meta' },
        h('b', {}, a.author),
        a.accepted ? h('i', { class: 'qa-chip ok' }, 'مقبولة ✓') : null,
        a.correction ? h('i', { class: 'qa-chip' }, 'تصحيح بمصدر') : null,
        h('i', { class: 'qa-chip soft' }, a.words + ' كلمة')),
      h('p', { class: 'qa-body' }, a.body),
      src ? h('a', { class: 'qa-src', href: src, target: '_blank', rel: 'noopener noreferrer' }, 'المصدر ↗') : null,
      accept || pick ? h('div', { class: 'rulerow' }, accept, pick) : null);
  }

  function qaQuestionCard(q) {
    const mineAnswer = (q.answers || []).some(a => a.mine);
    const canAnswer = !q.mine && !mineAnswer && !q.acceptedAnswerId;
    let form = null;
    if (canAnswer) {
      const ta = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'اكتب إجابتك…' });
      const src = h('input', { placeholder: 'رابط مصدر (لو بتصحح معلومة، المصدر إلزامي عمليًا)' });
      const cnt = h('span', { class: 'meta' }, 'الكلمات: 0 — لازم ٢٠ على الأقل');
      ta.addEventListener('input', () => {
        const n = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
        cnt.textContent = n < 20 ? `الكلمات: ${n} — ناقص ${20 - n}` : `الكلمات: ${n} ✓`;
      });
      form = h('div', { class: 'qa-form' }, ta, src,
        h('div', { class: 'daily-row' }, cnt,
          h('button', { class: 'btn small', onclick: async () => {
            const ok = await run(() => backend.qaAnswer(q.id, ta.value, src.value), 'إجابتك اتنشرت');
            if (ok) loadQa();
          } }, 'جاوب')));
    }
    return h('div', { class: 'card qa-q', 'data-search': q.text },
      h('div', { class: 'qa-meta' },
        h('b', {}, q.weekly ? '🏆 تحدي الأسبوع' : '❓ سؤال'),
        h('span', { class: 'meta' }, `${q.author} • ${q.answersCount} إجابة`),
        q.mine ? h('i', { class: 'qa-chip soft' }, 'سؤالك') : null),
      h('p', { class: 'txt' }, q.text),
      safeUrl(q.source) ? h('a', { class: 'qa-src', href: safeUrl(q.source), target: '_blank', rel: 'noopener noreferrer' }, 'المصدر ↗') : null,
      ...(q.answers || []).map(a => qaAnswerRow(q, a)),
      q.canAccept && !q.acceptedAnswerId && (q.answers || []).length ? note('اختار أفضل إجابة من اللي فوق.') : null,
      q.acceptedAnswerId ? note('السؤال اتقفل — الإجابة المقبولة فوق.') : null,
      form);
  }

  function qaTab() {
    if (qaErr) return [note(qaErr), h('button', { class: 'btn small', onclick: () => { qaErr = null; loadQa(); } }, 'جرّب تاني')];
    if (qaData === null) return [note('لحظة…')];
    const out = [];
    const wk = qaWeek || {};
    out.push(h('div', { class: 'daily' },
      h('div', { class: 'daily-tag' }, '🏆 تحدي الأسبوع'),
      wk.open
        ? h('p', { class: 'txt' }, wk.open.text)
        : note('مفيش تحدي مفتوح الأسبوع ده.'),
      wk.open ? h('div', { class: 'daily-row' },
        h('span', { class: 'price' }, `+${wk.open.points} نقطة للفايز`),
        h('span', { class: 'meta' }, `${wk.open.answersCount} إجابة`)) : null,
      wk.last ? h('p', { class: 'meta' }, `آخر فايز: ${wk.last.winner}`) : null));
    if (backend.isChair() && !wk.open) {
      const w = h('textarea', { rows: 2, maxlength: 400, placeholder: 'سؤال التحدي الأسبوعي…' }, qaWeeklyDraft);
      out.push(h('div', { class: 'qa-form' }, w, h('button', { class: 'btn small', onclick: async () => {
        const ok = await run(() => backend.qaWeeklyOpen(w.value), 'التحدي اتفتح');
        if (ok) { qaWeeklyDraft = ''; loadQa(); refreshWeekly(); }
      } }, 'افتح تحدي الأسبوع')));
    }
    const ask = h('textarea', { rows: 2, maxlength: 400, placeholder: 'اكتب سؤالك هنا…' }, qaAskDraft);
    out.push(h('div', { class: 'qa-form' }, ask, h('button', { class: 'btn small', onclick: async () => {
      const ok = await run(() => backend.qaAsk(ask.value), 'السؤال اتنشر');
      if (ok) { qaAskDraft = ''; loadQa(); }
    } }, 'انشر السؤال')));
    out.push(h('h3', {}, `الأسئلة (${qaData.length})`));
    if (!qaData.length) out.push(note('لسه مفيش أسئلة. أول سؤال بياخد نقاط مضاعفة على أول إجابة.'));
    for (const q of qaData) out.push(qaQuestionCard(q));
    out.push(h('p', { class: 'meta' }, 'النقاط بتتحسب لوحدها: أول إجابة على سؤال جديد ضعف النقاط، أفضل إجابة نقاط كبيرة، تصحيح بمصدر أعلى نقاط في المكان، وسؤال وصل ٣ إجابات بياخد صاحبه نقاط. إجابة أقل من ٢٠ كلمة ملهاش نقاط، والواحد ما يجاوبش مرتين على نفس السؤال.'));
    return out;
  }

  // ===== مهمة اليوم على شاشة المقهى =====
  let dailyState = null, dailyUp = null, dailyForm = { day: '', text: '', points: 5 };
  async function refreshDaily() {
    const chip = document.getElementById('daily');
    if (!chip) return;
    if (!backend.me()) { chip.hidden = true; return; }
    try { dailyState = await backend.dailyToday(); } catch { dailyState = null; }
    if (!dailyState) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.classList.toggle('done', !!dailyState.mine);
    const t = String(dailyState.text || '').trim();
    chip.textContent = dailyState.mine
      ? '✓ مهمة اليوم خلصت'
      : `☀️ مهمة اليوم (+${dailyState.points}): ${t.length > 70 ? t.slice(0, 70) + '…' : t}`;
  }
  document.addEventListener('click', async e => {
    const chip = e.target.closest && e.target.closest('#daily');
    if (!chip || !dailyState) return;
    if (dailyState.mine) { api.open('board'); return; }
    await run(async () => {
      const r = await backend.dailyClaim();
      dailyState = await backend.dailyToday();
      toast('خلصت مهمة اليوم — خدت ' + ((r && r.points) || 0) + ' نقطة');
    }, 'اتسجلت مهمة اليوم');
    refreshDaily();
  });

  function buildBubble() {
    if (wBubble) return wBubble;
    bubWho = h('div', { class: 'bub-who' });
    bubBody = h('div', { class: 'bub-body' });
    bubRow = h('div', { class: 'bub-row' });
    wBubble = h('div', { class: 'waiter-bub', role: 'dialog', 'aria-live': 'polite' },
      h('div', { class: 'bub-tail' }), bubWho, bubBody, bubRow);
    document.body.append(wBubble);
    setWho(wWho);
    return wBubble;
  }

  // اسم المتكلم ولونه في الفقاعة، عشان تعرف مين اللي بيكلمك من غير ما تقرا النص
  function setWho(who) {
    wWho = VOICES[who] ? who : 'waiter';
    if (!wBubble) return;
    wBubble.classList.toggle('mgr', wWho === 'manager');
    wBubble.classList.toggle('wtr', wWho === 'waitress');
    if (bubWho) bubWho.textContent = staffTitle(wWho);
  }

  function muteButton() {
    return h('button', { class: 'btn small ghost bub-mute', title: 'كتم الصوت', onclick: () => {
      setMuted(!isMuted()); stopVoice(); renderBubble();
    } }, isMuted() ? '🔇' : '🔊');
  }

  function renderBubble() {
    if (!wBubble) return;
    if (wMode === 'ceremony') {
      bubBody.replaceChildren(h('p', { class: 'bub-text' }, ceremonyText()));
      if (cerStep === 0) {
        bubRow.replaceChildren(
          h('button', { class: 'btn small ghost', onclick: () => ceremonyNotNow() }, 'ليس الآن'),
          h('div', { class: 'bub-btns' },
            h('button', { class: 'btn small', onclick: () => ceremonySeat() }, 'حسنًا، دُلّني')));
      } else if (cerStep === 2) {
        bubRow.replaceChildren(
          h('button', { class: 'btn small ghost', onclick: () => ceremonyNotNow() }, 'ليس الآن'),
          h('div', { class: 'bub-btns' },
            h('button', { class: 'btn small ghost', onclick: () => ceremonyGo('mine') }, '📋 طلباتي'),
            h('button', { class: 'btn small', onclick: () => ceremonyGo('order') }, '📝 طلب جديد')));
      } else {
        bubRow.replaceChildren();   // المراسم مالهاش صوت، فمفيش زر كتم
      }
      return;
    }
    if (wMode === 'guideInvite') {
      bubBody.replaceChildren(h('p', { class: 'bub-text' }, line('waitress', 'guideInvite')));
      bubRow.replaceChildren(
        h('button', { class: 'btn small ghost', onclick: () => hideBubble() }, 'مش دلوقتي'),
        h('div', { class: 'bub-btns' }, h('button', { class: 'btn small', onclick: () => startGuide() }, '🧭 يلا ورّيني')));
      return;
    }
    if (wMode === 'tour') {
      const st = TOUR[tourStep] || TOUR[0];
      const dots = h('div', { class: 'bub-dots' }, ...TOUR.map((_, i) => h('i', { class: i === tourStep ? 'on' : '' })));
      const body = [h('p', { class: 'bub-text' }, st.text)];
      bubBody.replaceChildren(...body);
      bubRow.replaceChildren(dots, h('div', { class: 'bub-btns' },
        h('button', { class: 'btn small ghost', onclick: () => endGuide() }, 'توقّف'),
        h('button', { class: 'btn small', onclick: () => guideNext() }, tourStep === TOUR.length - 1 ? 'تمام' : 'التالي')));
      return;
    }
    if (wMode === 'service') {
      const list = MENUS[wWho] || [];
      // البند اللي لسه مش مبني بيتعلّم «قريبًا» وبشكل مختلف، عشان ما يبانش شغال
      // البند اللي لسه مش مبني مش بيظهر خالص — مفيش وعود بـ«قريبًا»
      const items = list.filter(it => it.ready && (it.tab !== 'bets' || backend.isChair())).map(it => h('button', {
        class: 'bub-item' + (svcKey === it.key ? ' sel' : ''),
        onclick: () => pickService(it),
      }, it.label));
      bubBody.replaceChildren(
        h('p', { class: 'bub-text' }, svcKey ? serviceAnswer() : serviceGreeting()),
        h('div', { class: 'bub-menu' }, ...items));
      const row = [];
      if (svcKey) row.push(h('button', { class: 'btn small ghost', onclick: () => { svcKey = ''; renderBubble(); } }, 'رجوع'));
      row.push(h('div', { class: 'bub-btns' }, h('button', { class: 'btn small ghost', onclick: () => hideBubble() }, 'إغلاق')));
      bubRow.replaceChildren(...row);
      return;
    }
    const dots = h('div', { class: 'bub-dots' }, ...WAITER_STEPS.map((_, i) => h('i', { class: i === waiterStep ? 'on' : '' })));
    const next = h('button', { class: 'btn small', onclick: () => onBubbleNext() },
      waiterStep === WAITER_STEPS.length - 1 ? 'خلصنا' : 'التالي');
    bubBody.replaceChildren(h('p', { class: 'bub-text' }, stepText(waiterStep)));
    const hasAudio = STEPS_AUDIO && !STEPS_AUDIO_OFF.has(waiterStep + 1);
    bubRow.replaceChildren(dots, h('div', { class: 'bub-btns' }, hasAudio ? muteButton() : null, next));
  }

  // التسجيلات الجديدة بالفصحى بصوت سالم نفسه (Achird) — الشغل شغّال تاني.
  // الخطوة 3 اتسجلت بصيغة تانية غير المكتوب («لما تكون عندك… صارت النقاط ليك»)
  // فمش بنشغّلها لحد ما تتسجل من جديد؛ باقي الخطوات مظبوطة.
  const STEPS_AUDIO = true;
  // التسجيلات القديمة (١–٥) اتعملت على النص القديم، فما ينفعش تتشغّل على النص الجديد.
  // صوت سالم شغّال على الترحيب (خطوة ١ نصها ما اتغيرش)، والباقي نص مكتوب لحد ما يتسجل من جديد.
  const STEPS_AUDIO_OFF = new Set([2, 3, 4, 5, 6]);
  // خمس خطوات = خمس دوسات: الفقاعة بتفتح على الخطوة الأولى وصوتها شغّال،
  // وكل «التالي» بتقدّم خطوة، و«خلصنا» على آخر خطوة بتقفل وبس — مش بتبدأ المراسم من الأول.
  function onBubbleNext() {
    if (waiterStep + 1 >= WAITER_STEPS.length) { finishSteps(); return; }
    waiterStep++;
    renderBubble();
    if (STEPS_AUDIO && !STEPS_AUDIO_OFF.has(waiterStep + 1) && !isMuted()) playStep(waiterStep + 1);
  }
  function finishSteps() {
    markIntroSeen();
    stopVoice();
    setCerState('done');   // خلاص، مفيش مراسم تانية
    hideBubble();
  }

  // ===== خدمة كل شخصية: اللستة بتاعة اللي بيعمله هو =====
  function serviceGreeting() {
    if (wWho === 'manager') return line('manager', 'greet', { me: VOICES.manager.name }) + ' ' + line('manager', 'accountability');
    if (wWho === 'waitress') {
      const v = (backend.view && backend.view()) || {};
      const last = (v.mine || []).find(r => r && r.text);
      const inv = (priv && priv.invites) ? ' ' + line('waitress', 'inviteWaiting', { name: meName() || 'عضو' }) : '';
      return line('waitress', 'greet', { me: VOICES.waitress.name }) + ' ' + (last
        ? line('waitress', 'reminderLast', { last: String(last.text).slice(0, 40) })
        : line('waitress', 'followUp')) + inv;
    }
    return line('waiter', 'menu', { name: meName() || 'عضو' });
  }
  // رد صاحب المكان على البند المختار — بكلامه هو. اللي مش مبني بيقول إنه مش مبني.
  function serviceAnswer() {
    const it = (MENUS[wWho] || []).find(x => x.key === svcKey);
    if (!it) return serviceGreeting();
    const alias = meName() || '—';
    const vars = { n: backend.points(), p: alias, me: VOICES[wWho].name, name: alias };
    let t = it.line ? line(wWho, it.line, vars) : '';
    if (!t) t = serviceGreeting();
    if (!it.ready) t += ' ' + line(wWho, 'notReady');
    return t;
  }
  function pickService(it) {
    if (it.act === 'guide') { startGuide(); return; }
    if (it.act === 'tour') { startSteps(); return; }
    if (it.act === 'ceremony') { startCeremony(); return; }
    if (it.act === 'manager') { showService('manager'); return; }
    if (it.tab) {
      stopVoice();
      hooks.setWaiterTalking?.(false);
      hideBubble();
      hooks.nav?.(true);
      api.open(it.tab);
      return;
    }
    svcKey = it.key;
    renderBubble();
  }

  // ===== جولة التعريف: نور بتفتحها بعد القعدة، وكل واحد بيشرح بابه هو =====
  const tourWho = () => (TOUR[tourStep] && TOUR[tourStep].who) || 'waitress';
  // الكاميرا بتقف على نقطة ثابتة في أرض القاعة وتبص على اللي بيتكلم —
  // مش من مكان اللاعب، عشان ما تروحش جوه البار أو حيطة
  const TOUR_FROM = { x: 0, z: 1.6 };
  const tourFocus = who => {
    // خطوة سالم: الكاميرا بتفضل مكانها (وقفة نور) — مش بنحاول نلفّها ناحيته،
    // لأن مكانه بعد المراسم مش مضمون. اسمه على الفقاعة، وده كفاية.
    if (who === 'waiter') return;
    if (hooks.focusStaffAt) hooks.focusStaffAt(who, TOUR_FROM); else hooks.focusStaff?.(who);
  };
  function guideInvite() {
    if (api.isOpen()) return;
    buildBubble();
    setWho('waitress');
    wMode = 'guideInvite';
    wBubble.classList.add('show', 'pinned');
    hooks.setWaiterTalking?.(true);
    hooks.focusStaff?.('waitress');
    renderBubble();
  }
  function startGuide() {
    buildBubble();
    wMode = 'tour';
    tourStep = 0;
    hooks.standUp?.();               // الجولة بتتفرج واقف، مش من على التربيزة
    wBubble.classList.remove('pinned');
    wBubble.classList.add('show');
    hooks.setWaiterTalking?.(true);
    setWho(tourWho());
    tourFocus(tourWho());
    renderBubble();
  }
  function guideNext() {
    tourStep++;
    if (tourStep >= TOUR.length) { endGuide(); return; }
    const who = tourWho();
    if (who !== wWho) {
      setWho(who);
      tourFocus(who);
      // كاميرا تانية بعد لحظة: لو الانزلاق الأول اتلغى أو اتعوق بحاجة في القاعة
      if (who !== 'waiter') setTimeout(() => { if (wMode === 'tour' && tourWho() === who) tourFocus(who); }, 900);
    }
    renderBubble();
  }
  function endGuide() {
    stopVoice();
    wMode = 'service';
    hooks.setWaiterTalking?.(false);
    hideBubble();
  }

  function hideBubble() {
    if (!wBubble) return;
    wBubble.classList.remove('show');
    wBubble.classList.remove('pinned');
    // مهم: زر «تكلّم مع …» بيتخفي طول ما الفقاعة شغالة، فلازم يرجع يبان
    // أول ما الفقاعة تقفل — بأي طريقة (زر إغلاق، مؤقّت، أو اختيار قسم).
    hooks.setWaiterTalking?.(false);
  }

  // تبويب «📖 النادل يشرح» في اللوحة: نفس خطوات سالم، مكتوبة، ومنه يبدأ الشرح المتحرّك
  function introTab() {
    return h('div', {},
      h('p', { class: 'lead' }, 'سالم يشرح المكان في خمس خطوات.'),
      ...WAITER_STEPS.map((t, i) => h('div', { class: 'card' },
        h('div', { class: 'cardhead' }, h('b', {}, 'الخطوة ' + (i + 1))),
        h('div', {}, t))),
      h('button', { class: 'btn', onclick: () => { api.close(); startSteps(); } }, 'شغّل الشرح خطوة خطوة'));
  }

  function startSteps() {
    clearCerTimers();   // أي فقاعة جديدة تلغي قفلة المراسم المتأخرة
    buildBubble();
    setWho('waiter');
    greetName = meName();
    wMode = 'steps';
    introStarted = true;   // الدوسة اللي فتحت الشرح هي نفسها إذن الصوت
    waiterStep = 0;
    wBubble.classList.remove('pinned');
    wBubble.classList.add('show');
    hooks.setWaiterTalking?.(true);
    hooks.focusWaiter?.();
    renderBubble();
    if (STEPS_AUDIO && !STEPS_AUDIO_OFF.has(1) && !isMuted()) playStep(1);
  }

  // ===== مراسم أول زيارة: النادل يكلّم العضو من ورا البار، والكاميرا تقعّده على تربيزة =====
  // 0 ترحيب من البار ← 1 الكاميرا تنزلق للتربيزة والقعدة ← 2 النادل يسأل عن الطلب ← 3 «مش دلوقتي»
  // العلامة لكل عضو على حدة، مش لكل متصفح: حساب جديد على نفس الموبايل لازم يشوف المراسم.
  const CER_KEY = 'info_cafe_ceremony_v1';   // '' = لسه، 'later' = قال مش دلوقتي، 'done' = خلصت
  const cerKey = () => { const m = backend.me(); return CER_KEY + ':' + ((m && m.id) || 'anon'); };
  const cerState = () => { try { return localStorage.getItem(cerKey()) || ''; } catch { return 'done'; } };
  const setCerState = v => { try { localStorage.setItem(cerKey(), v); } catch { /* التخزين غير متاح */ } };
  let cerStep = 0, cerTimer = null, cerTable = null, cerReturn = null, cerReturned = false, cerGuide = null;

  function ceremonyText() {
    const who = meName();
    if (cerStep === 0) return line('waiter', who ? 'greetName' : 'greet', { name: who, me: VOICES.waiter.name });
    if (cerStep === 1) return line('waiter', 'ceremonyIntro');
    if (cerStep === 2) return line('waiter', 'ceremonyAsk');
    return line('waiter', 'later');
  }
  // نص لافتة الترابيزة: طلبه المفتوح، أو مهمته الحالية، أو فاضي
  function memberTableBadge() {
    const v = (backend.view && backend.view()) || {};
    const openReq = (v.mine || []).find(r => ['open', 'claimed', 'delivered', 'accepted', 'disputed'].includes(r.status));
    if (openReq) return 'طلبك: ' + String(openReq.text || '').slice(0, 40);
    const task = (v.tasks || []).find(t => ['open', 'claimed'].includes(t.status));
    if (task) return 'مهمتك: ' + String(task.text || '').slice(0, 40);
    return '';
  }
  function clearCerTimers() {
    if (cerTimer) { clearTimeout(cerTimer); cerTimer = null; }
    if (cerGuide) { clearTimeout(cerGuide); cerGuide = null; }
  }
  function startCeremony() {
    buildBubble();
    setWho('waiter');
    wMode = 'ceremony'; cerStep = 0;
    clearCerTimers();
    wBubble.classList.remove('pinned');
    wBubble.classList.add('show');
    hooks.setWaiterTalking?.(true);
    hooks.snapToStaff?.('waiter');   // الكاميرا تبقى وش لوش مع سالم قبل ما الفقاعة تظهر
    renderBubble();
    // لو العضو ما داسش، نكمّل لوحدنا — المراسم ما تعلقش أبدًا
    cerTimer = setTimeout(() => { if (wMode === 'ceremony' && cerStep === 0) ceremonySeat(); }, 5000);
  }
  // الكاميرا تنزلق للتربيزة، والعضو يقعد، وبعدها النادل يسأل
  function ceremonySeat() {
    if (wMode !== 'ceremony' || cerStep !== 0) return;
    clearCerTimers();
    cerStep = 1;
    wBubble.classList.add('pinned');   // من هنا الفقاعة تثبت تحت الشاشة مش على راس النادل
    renderBubble();
    const t = (hooks.nearestTable && hooks.nearestTable()) || 0;
    cerTable = t;
    // لو المشهد لسه بيحمّل، بنحاول تاني لحد ما يبقى جاهز (وبعدها بنكمّل بأي حال)
    const trySeat = (left) => {
      const p = hooks.seatAt?.(t);
      if (p === undefined && left > 0) return new Promise(r => setTimeout(r, 700)).then(() => trySeat(left - 1));
      return Promise.resolve(p);
    };
    const moved = trySeat(4);
    const safety = new Promise(r => setTimeout(r, 4000));
    Promise.race([moved, safety]).then(() => {
      if (wMode !== 'ceremony' || cerStep !== 1) return;
      hooks.setTableBadge?.(t, memberTableBadge());
      cerStep = 2; renderBubble();
      // نور بتدخل بعد سالم: دعوة قصيرة لجولة التعريف (ولو ما ردّش، كل حاجة زي ما هي)
      clearTimeout(cerGuide);
      cerGuide = setTimeout(() => {
        cerGuide = null;
        if (wMode !== 'ceremony' || cerStep !== 2 || api.isOpen()) return;
        if (!wBubble || !wBubble.classList.contains('show')) return;
        guideInvite();
      }, 4000);
    }).catch(() => { if (cerStep === 1) { cerStep = 2; renderBubble(); } });
  }
  function ceremonyGo(tabId) {
    setCerState('done');
    clearCerTimers();
    stopVoice();
    hooks.setWaiterTalking?.(false);
    hideBubble();
    hooks.nav?.(true);
    api.open(tabId);
  }
  function ceremonyNotNow() {
    clearCerTimers();
    if (cerTable != null) { hooks.setTableBadge?.(cerTable, ''); cerTable = null; }
    hooks.standUp?.();
    wBubble.classList.remove('pinned');
    wMode = 'ceremony'; cerStep = 3;
    renderBubble();
    hooks.setWaiterTalking?.(false);
    // القفلة المتأخرة تخص المراسم بس — لو العضو فتح فقاعة تانية في الوقت ده، ما تقفلهاش
    cerTimer = setTimeout(() => { if (wMode === 'ceremony' && cerStep === 3) hideBubble(); cerTimer = null; }, 2800);
    if (cerReturned) { setCerState('done'); return; }   // قالها تاني: بنبطّل نسأل
    setCerState('later');
    // النادل يرجع يسأل تاني بعد شوية لو العضو لسه في القاعة ومافتحش حاجة
    if (cerReturn) clearTimeout(cerReturn);
    cerReturn = setTimeout(() => { cerReturn = null; ceremonyReturn(); }, 90000);
  }
  // رجوع النادل بعد «مش دلوقتي» — سؤال هادي، مرة واحدة بس
  function ceremonyReturn() {
    if (!backend.me() || api.isOpen()) return;
    if (wBubble && wBubble.classList.contains('show')) return;
    buildBubble();
    setWho('waiter');
    wMode = 'ceremony'; cerStep = 2; cerReturned = true;
    wBubble.classList.add('show', 'pinned');
    hooks.setWaiterTalking?.(true);
    renderBubble();
  }

  // الباب الواحد للكلام مع أي حد من الطقم
  function showService(who, opts = {}) {
    clearCerTimers();
    buildBubble();
    setWho(who);
    wMode = 'service'; svcKey = '';
    wBubble.classList.remove('pinned');
    wBubble.classList.add('show');
    hooks.setWaiterTalking?.(true);
    hooks.focusStaff?.(who);
    renderBubble();
    if (opts.autoHide) setTimeout(() => { if (wMode === 'service' && !svcKey) hideBubble(); }, opts.autoHide);
  }
  const showMenu = () => showService('waiter');
  const showManager = () => showService('manager');

  // أول زيارة: المراسم. بعدها: نور ترحّب. زر ☕ بيفتح لستة سالم على طول.
  function startWaiterIntro() {
    const st = cerState();
    if (!st) { whenReady(startCeremony); return; }
    if (st === 'later') { whenReady(ceremonyReturn); return; }
    whenReady(() => showService('waitress', { autoHide: 14000 }));
  }
  // الفقاعة بتلزق في راس اللي بيتكلم، فلازم المشهد يكون جاهز الأول — بنستنى شوية وبعدها بنكمّل برضه
  function whenReady(fn, left = 14) {
    if (!hooks.worldReady || hooks.worldReady() || left <= 0) { fn(); return; }
    setTimeout(() => whenReady(fn, left - 1), 500);
  }

  // بتتنادى كل فريم من main.js عشان الفقاعة تفضل ملزوقة في راس النادل
  function tickWaiter(anchor) {
    if (!wBubble || !wBubble.classList.contains('show')) return;
    // الفقاعة المثبتة تحت الشاشة مش محتاجة أنشور، ومكانها ثابت مهما اتحركت الكاميرا
    if (wBubble.classList.contains('pinned')) return;
    const a2 = (hooks.anchorFor ? hooks.anchorFor(wWho) : null) || anchor;
    if (!a2) { wBubble.classList.add('float'); return; }   // مشهد لسه بيحمّل: الفقاعة تحت الشاشة، مش برّاها
    anchor = a2;
    // لو اللي بيتكلم برّه الشاشة: الشرح والترحيب بيستخبوا (زي الأول)،
    // لكن المنيو والمدير والمراسم ما يختفوش — يقفوا تحت الشاشة بدل ما يغيبوا.
    const off = !a2.visible;
    wBubble.classList.toggle('behind', off && wMode === 'steps');
    wBubble.classList.toggle('float', off && wMode !== 'steps');
    // الاسم المستعار ممكن يوصل من الخادم بعد ما الفقاعة ظهرت — نحدّث الترحيب أول ما يوصل
    if (wMode === 'steps' && waiterStep <= 0) {
      const n = meName();
      if (n && n !== greetName) { greetName = n; renderBubble(); }
    }
    const W = innerWidth, H = innerHeight;
    const halfW = Math.min(180, W * 0.39);
    const x = Math.max(halfW + 6, Math.min(W - halfW - 6, anchor.x));
    const bh = wBubble.offsetHeight || 200;   // الفقاعة تقف كاملة على الشاشة، حتى لو طويلة على الموبايل
    const topEl = document.querySelector('#hud .top');
    const topPad = (topEl ? topEl.offsetHeight : 48) + 18;   // ما نغطيش الشريط العلوي
    const y = Math.max(bh + topPad, Math.min(H - 40, anchor.y));
    wBubble.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
    // اللوحة مفتوحة = الفقاعة ورا اللوحة: ما تغطّيش نص الشاشة
    wBubble.classList.toggle('behind', !anchor.visible || !el.sheet.hidden);
  }

  function orderTab() {
    const text = h('textarea', { rows: 5, placeholder: 'ما المعلومة التي تريد أن تعرفها؟ اشرح بوضوح ما تحتاجه.', oninput: e => draft.text = e.target.value }, draft.text);
    // سعرين بس (قرار أحمد): مهمة صغيرة 5، كبيرة 15
    const priceRow = h('div', { class: 'prices' }, ...PRICES.map(p => h('button', {
      class: 'btn small' + (Number(draft.price) === p.value ? '' : ' ghost'),
      onclick: () => { draft.price = p.value; render(); },
    }, p.label)));

    // المرفقات: صور مضغوطة في المتصفح + تسجيل صوتي واحد
    const picker = h('input', {
      type: 'file', accept: 'image/*', multiple: true, style: 'display:none',
      onchange: async e => {
        const room = MEDIA.MAX_IMAGES - pendingMedia.images.length;
        const files = [...e.target.files].slice(0, Math.max(0, room));
        for (const f of files) {
          try { const img = await compressImage(f); pendingMedia.images.push(img); }
          catch (err) { toast(err && err.message ? err.message : 'مش عارفين نجهّز الصورة.', true); }
        }
        if (e.target.files.length > files.length) toast(`أقصى عدد صور ${MEDIA.MAX_IMAGES}.`, true);
        e.target.value = ''; render();
      },
    });
    const imgBtn = h('button', { class: 'btn small ghost', onclick: () => { if (pendingMedia.images.length >= MEDIA.MAX_IMAGES) return toast(`أقصى عدد صور ${MEDIA.MAX_IMAGES}.`, true); picker.click(); } },
      `📷 صورة (${pendingMedia.images.length}/${MEDIA.MAX_IMAGES})`);
    const recBtn = canRecord()
      ? h('button', { class: 'btn small ghost' + (recorder ? ' gold' : ''), onclick: toggleRec },
        pendingMedia.voice ? '🎙️ التسجيل جاهز — دوس للمسح' : recorder ? '⏹️ وقّف التسجيل' : '🎙️ سجّل فويس (دقيقة)')
      : null;
    const chips = [
      ...pendingMedia.images.map((img, i) => h('span', { class: 'chip' }, `صورة ${i + 1} • ${Math.round(img.blob.size / 1024)} ك.ب`)),
      pendingMedia.voice ? h('span', { class: 'chip' }, `فويس • ${Math.round((pendingMedia.voice.durationMs || 0) / 1000)} ثانية`) : null,
    ].filter(Boolean);

    return h('div', { class: 'form' }, h('label', {}, 'طلبك للنادل'), text, h('label', {}, `السعر بالنقاط (رصيدك ${backend.points()})`), priceRow,
      note(`بنحجز النقاط أول ما تنشر، وبتوصل كاملة لمقدّم الإجابة بعد ما تقبل وتعدّي مهلة ${CONFIG.DISPUTE_WINDOW_DAYS} أيام.`),
      h('label', {}, 'لو المعلومة صورة أو تسجيل، ارفقها هنا (اختياري)'),
      h('div', { class: 'rulerow' }, imgBtn, recBtn, picker),
      chips.length ? h('div', { class: 'chips' }, ...chips) : null,
      note('الصور والتسجيل بيشوفهم صاحب الطلب والمجيب ورئيس المجلس بس.'),
      h('button', { class: 'btn', onclick: async () => {
        const ok = await run(async () => {
          const created = await backend.act('postRequest', { text: text.value, price: Number(draft.price) });
          const id = created && created.id;
          if (id && (pendingMedia.images.length || pendingMedia.voice)) {
            await backend.attachMedia(id, pendingMedia.images, pendingMedia.voice);
          }
        }, 'سجّل النادل طلبك على اللوحة');
        if (ok) { draft = { text: '', price: PRICES[0].value }; pendingMedia = { images: [], voice: null }; tab = 'mine'; }
        render();
      } }, 'ارسل الطلب'));
  }
  function walletTab(v) {
    const names = { grant: 'رصيد ابتدائي', hold: 'حجز لطلب', refund: 'استرداد', payout: 'مستحقات مهمة', fee: 'رسوم', penalty: 'غرامة مهمة', answer: 'نقاط إجابة', accepted: 'أفضل إجابة', correction: 'تصحيح بمصدر', weekly: 'تحدي الأسبوع', three_answers: 'سؤال وصل ٣ إجابات', invite: 'دعوة ناجحة' };
    const bal = backend.points();
    return [h('div', { class: 'big' }, `${bal} نقطة`),
      bal < 0 ? note(`رصيدك بالسالب: عليك ${Math.abs(bal)} نقطة. أي نقاط تيجيك بتتخصم منها لحد ما تتسدد.`) : null,
      note('النقاط دي مش فلوس.'),
      ...(v.ledger.length ? v.ledger.map(e => h('div', { class: 'row' }, h('span', {}, names[e.reason] || e.reason), h('b', { class: e.to === backend.userId ? 'plus' : 'minus' }, (e.to === backend.userId ? '+' : '−') + e.amount), h('span', { class: 'meta' }, fmt(e.at)))) : [])];
  }
  // نفس قاعدة الخادم: 8 أحرف على الأقل + حرف + رقم
  const strongEnough = v => typeof v === 'string' && v.length >= 8 && /[A-Za-z]/.test(v) && /[0-9]/.test(v);

  // كلمة المرور من غير إيميل: العضو يغيّرها بنفسه بكلمته الحالية
  function passwordTab() {
    const cur = pwField('كلمة المرور الحالية');
    const nw = pwField('كلمة المرور الجديدة (8 أحرف على الأقل، فيها حرف ورقم)', 'new-password');
    const nw2 = pwField('اكتبها مرة تانية', 'new-password');
    return [
      note('اكتب كلمتك الحالية والجديدة.'),
      h('div', { class: 'form' },
        h('label', {}, 'كلمة المرور الحالية'), cur,
        h('label', {}, 'كلمة المرور الجديدة'), nw,
        h('label', {}, 'تأكيد كلمة المرور الجديدة'), nw2,
        h('button', { class: 'btn', onclick: async () => {
          if (nw.value !== nw2.value) return toast('الكلمتين مش زي بعض.', true);
          if (!strongEnough(nw.value)) return toast('كلمة المرور لازم 8 أحرف على الأقل وفيها حرف ورقم.', true);
          const ok = await run(() => backend.changePassword(cur.value, nw.value), 'اتغيرت كلمة المرور. استخدمها في الدخول من الآن.');
          if (ok) render();
        } }, 'غيّر كلمة المرور')),
      note('نسيتها؟ رئيس المجلس يعملك واحدة جديدة ويبعتهالك.')];
  }

  // ===== المهمة السرية: عضو بيعرض شغل بسعر على عضو اختاره من «الإنجاز»،
  // ===== ورئيس المجلس بيوافق الأول — وبعدها العرض بيروح للعضو هو بس =====
  // شيب الحالة بالعامية وبكلمة واحدة — التفاصيل تحت على الكارت
  const SECRET_ST = {
    awaiting_chair: 'مستنية الموافقة',
    offered: 'مستنية رد العضو',
    accepted: 'شغّالة',
    delivered: 'اتسلّمت',
    approved: 'اتقبلت',
    refused: 'اعتذر',
    chair_rejected: 'رئيس المجلس رفضها',
    withdrawn: 'سحبتها',
    cancelled_short: 'اتلغت',
    disputed: 'شكوى مفتوحة',
    refunded: 'اترجعت',
    expired: 'خلصت المدة',
  };
  const SECRET_MIN = 50;
  const fmtLeft = ms => {
    if (ms <= 0) return 'خلص الوقت';
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    if (h > 0) return `${h} ساعة و${m} دقيقة`;
    return `${Math.max(1, m)} دقيقة`;
  };
  const penOf = m => Math.floor(Number(m.price || 0) * Number(m.penaltyPercent == null ? 30 : m.penaltyPercent) / 100);
  const deadlineLine = m => m.deadlineAt
    ? `المدة: لحد ${fmt(m.deadlineAt)}` + (Date.now() > m.deadlineAt ? ' — خلصت' : ` — فاضل ${fmtLeft(m.deadlineAt - Date.now())}`)
    : 'من غير مدة';
  let secretToMe = 'loading', secretOut = 'loading', secretErr = false;
  let secretForm = { targetId: '', text: '', price: '', days: '', penalty: '' };
  let missionTick = null;
  let reoffer = null; // { id, targetId, price }

  function loadSecret() {
    secretErr = false; secretToMe = 'loading'; secretOut = 'loading';
    Promise.all([backend.secretMine(), backend.secretAuthored(), backend.leaderboardRows()])
      .then(([a, b]) => { secretToMe = a || []; secretOut = b || []; render(); })
      .catch(() => { secretErr = true; secretToMe = 'error'; secretOut = 'error'; render(); });
  }

  // العضو المختار بيتاخد من لوحة الإنجاز: نشيط وسريع باين من الأرقام
  function secretPicker(name, value, onpick) {
    const rows = leaderboardRows(backend.leaderboard ? backend.leaderboard() : []).filter(m => m.id && !m.me && !m.chair);
    if (!rows.length) return note('مفيش أعضاء تانيين تختار منهم لسه.');
    return h('div', { class: 'picks' }, ...rows.slice(0, 30).map(m => h('label', { class: 'pick' },
      h('input', { type: 'radio', name, value: m.id, checked: value === m.id, onchange: () => onpick(m.id) }),
      h('span', {}, m.pseudonym),
      h('span', { class: 'meta' }, `حلّ ${m.solved} • قبول ${m.rate === null ? '—' : m.rate + '%'} • ${m.pointsEarned} نقطة`))));
  }

  function openSecretChat(id) { privOpenNext = id; goTab('private'); }

  function reofferForm(m) {
    const price = h('input', { placeholder: 'السعر الجديد', inputmode: 'numeric', value: reoffer.price, oninput: e => { reoffer.price = e.target.value; } });
    return h('div', { class: 'form' },
      note('نفس العضو تاني لازم سعر أعلى. أو اختار عضو تاني.'),
      secretPicker('reofferTarget', reoffer.targetId, id => { reoffer.targetId = id; }),
      price,
      h('button', { class: 'btn', onclick: () => {
        run(async () => { await backend.secretReoffer(m.id, reoffer.targetId, reoffer.price); reoffer = null; loadSecret(); }, 'راح لرئيس المجلس تاني');
      } }, 'ابعت تاني'));
  }

  function missionTab() {
    const out = [];
    if (!backend.secretMine) { out.push(note('المهمة السرية بتشتغل على الحساب الحقيقي بس.')); return out; }
    // العدّادات بتتحدّث كل دقيقة والتبويب مفتوح
    if (!missionTick) missionTick = setInterval(() => { if (tab === 'mission' && !chat) render(); }, 60000);
    if (secretToMe === 'loading') { loadSecret(); out.push(note('لحظة…')); return out; }
    if (secretErr) {
      out.push(h('div', { class: 'card' },
        h('div', { class: 'cardhead' }, h('b', {}, 'المهمة السرية'), h('span', { class: 'st' }, 'مش عارفين نوصلها')),
        h('div', {}, 'حصلت مشكلة وإحنا بنجيب العروض. ده مش معناه إن مفيش عروض — جرّب تاني.'),
        h('button', { class: 'btn', onclick: () => { loadSecret(); render(); } }, 'جرّب تاني')));
      return out;
    }
    out.push(h('p', { class: 'hint' }, 'مهمة سرية: تعرض شغل بسعر على عضو واحد انت اخترته. ما تظهرش على اللوحة، ومحدش يشوفها غيرك والعضو ورئيس المجلس.'));

    out.push(h('h3', {}, 'عروض وصلتلك'));
    if (!secretToMe.length) out.push(note('مفيش عروض سرية وصلتلك لحد دلوقتي.'));
    for (const m of secretToMe) {
      out.push(h('div', { class: 'card' },
        h('div', { class: 'cardhead' }, h('b', {}, m.author), h('span', { class: 'st' }, SECRET_ST[m.status] || m.status)),
        h('div', {}, m.text),
        h('div', { class: 'meta' }, `${m.price} نقطة`),
        h('div', { class: 'meta' }, deadlineLine(m)),
        (m.deadlineAt && (m.status === 'offered' || m.status === 'accepted'))
          ? note(`لو المدة خلصت من غير تسليم: المحجوز بيرجع لصاحب المهمة، وعليك جزاء ${m.penaltyPercent == null ? 30 : m.penaltyPercent}% = ${penOf(m)} نقطة.`)
          : null,
        m.status === 'expired'
          ? note(`خلصت المدة من غير تسليم: المحجوز رجع لصاحب المهمة، واتخصم منك ${m.penaltyCharged || penOf(m)} نقطة جزاء.`)
          : null,
        m.status === 'cancelled_short'
          ? note('العرض اتلغى: رصيد صاحبه ما كانش يغطي السعر وقت القبول. التعويض وصلّك في رصيدك.')
          : null,
        m.status === 'delivered'
          ? note(`سلّمت — صاحب المهمة بيراجع. فاضل ${fmtLeft((m.reviewDueAt || 0) - Date.now())} وبعدها بتتقبل تلقائي والنقاط تنزل رصيدك.`)
          : null,
        m.status === 'approved'
          ? note('اتقبلت والنقاط نزلت رصيدك' + (m.autoApproved ? ' — موافقة تلقائية بعد مدة المراجعة.' : '.'))
          : null,
        m.status === 'disputed'
          ? note('صاحب المهمة اعترض، والشكوى عند رئيس المجلس. النقاط محجوزة لحد حكمه.')
          : null,
        m.status === 'refunded'
          ? note('رئيس المجلس رجّع النقاط لصاحب المهمة.')
          : null,
        m.status === 'accepted'
          ? h('button', { class: 'btn small', onclick: () => run(async () => { await backend.secretDeliver(m.id); loadSecret(); }, 'اتسجل التسليم — صاحب المهمة عنده ٥ ساعات يرد') }, 'سلّمت')
          : null,
        m.status === 'offered'
          ? h('div', { class: 'rulerow' },
              h('button', { class: 'btn small', onclick: async () => {
                const r = await run(async () => await backend.secretRespond(m.id, true), '');
                loadSecret();
                if (r && r.cancelled) toast(r.message || 'العرض اتلغى.', true);
                else if (r && r.ok === false) toast(r.message || 'ما قدرناش نقبل.', true);
                else if (r) toast('قبلت — الدردشة اتفتحت');
              } }, 'اقبل'),
              h('button', { class: 'btn small ghost', onclick: () => run(async () => { await backend.secretRespond(m.id, false); loadSecret(); }, 'اعتذرت') }, 'اعتذر'))
          : null,
        (m.status === 'accepted' && m.chatId)
          ? h('button', { class: 'btn small', onclick: () => openSecretChat(m.chatId) }, 'افتح الدردشة')
          : null));
    }

    out.push(h('h3', {}, 'ابعت مهمة سرية'));
    const bal = backend.points ? backend.points() : 0;
    if (bal < SECRET_MIN) {
      out.push(note(`المهمة السرية محتاجة ${SECRET_MIN} نقطة على الأقل. عندك ${bal} نقطة.`));
    } else {
      out.push(h('p', { class: 'hint' }, 'اختار العضو من «الإنجاز» — اللي باين إنه نشيط وسريع. العرض ما بيوصلش له غير لما رئيس المجلس يوافق، ورصيدك ما بيتحجزش غير لما هو يقبل.'));
      out.push(secretPicker('secretTarget', secretForm.targetId, id => { secretForm.targetId = id; }));
      const txt = h('input', { placeholder: 'المهمة المطلوبة', maxlength: 300, value: secretForm.text, oninput: e => { secretForm.text = e.target.value; } });
      const price = h('input', { placeholder: 'السعر بالنقاط', inputmode: 'numeric', value: secretForm.price, oninput: e => { secretForm.price = e.target.value; } });
      const days = h('input', { placeholder: 'مدة اختيارية بالأيام (فاضية = من غير مدة)', inputmode: 'numeric', value: secretForm.days, oninput: e => { secretForm.days = e.target.value; } });
      const pen = h('input', { placeholder: 'نسبة الجزاء % لو المدة خلصت (افتراضي ٣٠)', inputmode: 'numeric', value: secretForm.penalty, oninput: e => { secretForm.penalty = e.target.value; } });
      out.push(h('div', { class: 'form' }, txt, price, days, pen,
        h('button', { class: 'btn', onclick: () => {
          if (!secretForm.targetId) return toast('اختار العضو الأول.', true);
          run(async () => {
            await backend.secretCreate(secretForm.targetId, secretForm.text, secretForm.price, secretForm.days, secretForm.penalty);
            secretForm = { targetId: '', text: '', price: '', days: '', penalty: '' };
            loadSecret();
          }, 'راح لرئيس المجلس للموافقة');
        } }, 'ابعت لرئيس المجلس')));
    }

    out.push(h('h3', {}, 'عروض بعتها'));
    if (!secretOut.length) out.push(note('لسه ما بعتّش عروض سرية.'));
    for (const m of secretOut) {
      out.push(h('div', { class: 'card' },
        h('div', { class: 'cardhead' }, h('b', {}, 'لـ ' + m.target), h('span', { class: 'st' }, SECRET_ST[m.status] || m.status)),
        h('div', {}, m.text),
        h('div', { class: 'meta' }, `${m.price} نقطة` + (m.status === 'accepted' ? ' • محجوزة من رصيدك' : '')),
        h('div', { class: 'meta' }, deadlineLine(m)),
        (m.deadlineAt && (m.status === 'offered' || m.status === 'accepted'))
          ? note(`لو المدة خلصت من غير تسليم: المحجوز يرجع لك كامل، وعليه جزاء ${m.penaltyPercent == null ? 30 : m.penaltyPercent}% = ${penOf(m)} نقطة.`)
          : null,
        m.status === 'expired'
          ? note(`خلصت المدة من غير تسليم: المحجوز رجع لك، واتحوّل لك ${m.penaltyCharged || penOf(m)} نقطة جزاء من المنفّذ.`)
          : null,
        m.chairNote ? note('ملاحظة رئيس المجلس: ' + m.chairNote) : null,
        m.status === 'delivered'
          ? h('div', {},
              note(`العضو قال إنه سلّم. عندك ${fmtLeft((m.reviewDueAt || 0) - Date.now())} توافق أو تعترض — لو ما ردّتش، بتتقبل تلقائي والنقاط تنزل رصيده.`),
              h('div', { class: 'rulerow' },
                h('button', { class: 'btn small', onclick: () => run(async () => { await backend.secretAuthorDecide(m.id, true); loadSecret(); }, 'اتقبلت والنقاط نزلت رصيده') }, 'موافق — النقاط تروح له'),
                h('button', { class: 'btn small ghost', onclick: () => {
                  const why = prompt('سبب الاعتراض؟ (بيروح لرئيس المجلس)');
                  if (why === null) return;
                  run(async () => { await backend.secretAuthorDecide(m.id, false, why); loadSecret(); }, 'اتفتحت شكوى عند رئيس المجلس');
                } }, 'اعترض')))
          : null,
        m.status === 'approved'
          ? note('اتقبلت' + (m.autoApproved ? ' تلقائي بعد مدة المراجعة' : '') + ' — النقاط نزلت رصيد العضو.')
          : null,
        m.status === 'disputed'
          ? note('الشكوى عند رئيس المجلس' + (m.disputeReason ? ': ' + m.disputeReason : '.'))
          : null,
        m.status === 'refunded'
          ? note('رئيس المجلس رجّع لك النقاط' + (m.rulingNote ? ' — ' + m.rulingNote : '.'))
          : null,
        m.status === 'cancelled_short'
          ? note('العرض اتلغى: رصيدك ما كانش يغطي السعر وقت القبول، واتحوّل ليه ' + (m.penaltyPoints || 0) + ' نقطة تعويض عن وقته.')
          : null,
        m.status === 'accepted'
          ? h('div', { class: 'form' },
              note('لو اتفقتوا على سعر تاني، ثبّته هنا والحجز بيتحرّك للسعر ده في نفس اللحظة.'),
              h('input', { placeholder: 'السعر المتفق عليه', inputmode: 'numeric', value: String(m.price), oninput: e => { m._agreed = e.target.value; } }),
              h('button', { class: 'btn small', onclick: () => {
                run(async () => { await backend.secretAgreePrice(m.id, m._agreed ?? m.price); loadSecret(); }, 'الحجز اتحرّك للسعر المتفق عليه');
              } }, 'اتفقنا على السعر ده'))
          : null,
        (m.status === 'awaiting_chair' || m.status === 'offered')
          ? h('button', { class: 'btn small ghost', onclick: () => run(async () => { await backend.secretWithdraw(m.id); loadSecret(); }, 'سحبت العرض') }, 'اسحب العرض')
          : null,
        (m.status === 'accepted' && m.chatId)
          ? h('button', { class: 'btn small', onclick: () => openSecretChat(m.chatId) }, 'افتح الدردشة')
          : null,
        m.canReoffer
          ? (reoffer && reoffer.id === m.id
              ? reofferForm(m)
              : h('button', { class: 'btn small', onclick: () => { reoffer = { id: m.id, targetId: m.targetId, price: String(Number(m.price) + 5) }; render(); } }, 'ابعت تاني'))
          : null));
    }
    return out;
  }

  // ===== الرهانات: سالم بيفتح، العضو بيحجز، كمال بيسجّل النتيجة =====
  let betsData = null, betForm = { question: '', kind: 'yesno', prediction: '', amount: 5 };
  function betsTab() {
    const out = [];
    const chair = !!(backend.isChair && backend.isChair());
    if (betsData == null) {
      out.push(note('لحظة…'));
      backend.betsList().then(b => { betsData = b || []; render(); }).catch(() => { betsData = []; });
      return out;
    }
    if (chair) {
      const q = h('input', { placeholder: 'سؤال الرهان (له إجابة قاطعة)', value: betForm.question });
      const kind = h('select', {}, h('option', { value: 'yesno' }, 'نعم / لا'), h('option', { value: 'number' }, 'رقم'));
      out.push(h('div', { class: 'form' }, h('label', {}, 'رهان جديد من سالم'), q, kind,
        h('button', { class: 'btn', onclick: async () => {
          const ok = await run(async () => { await backend.betCreate(q.value, kind.value); betsData = await backend.betsList(); }, 'اتفتح الرهان');
          betForm.question = '';
          if (ok) render();
        } }, 'افتح الرهان')));
    }
    if (!betsData.length) { out.push(note('مفيش رهانات دلوقتي.')); return out; }
    for (const b of betsData) {
      const mine = b.mine;
      const statusLabel = { open: 'مفتوح', closed: 'مقفول ومستني النتيجة', settled: 'خلص ودفع', void: 'اتلغى' }[b.status] || b.status;
      out.push(h('div', { class: 'card' },
        h('div', { class: 'cardhead' }, h('b', {}, b.question), h('span', { class: 'st' }, statusLabel)),
        h('div', { class: 'meta' }, `المجموع ${b.total} نقطة • ${b.players} لاعب`),
        mine ? h('div', {}, `حجزك: ${mine.prediction} — ${mine.amount} نقطة`) : null,
        b.status === 'settled' ? h('div', { class: 'answer' }, 'الإجابة: ' + (b.answer || '—')) : null));
      if (b.status === 'open' && !mine) {
        if (b.kind === 'yesno') {
          out.push(h('div', { class: 'rulerow' },
            h('button', { class: 'btn small', onclick: () => stake(b, 'نعم') }, 'نعم'),
            h('button', { class: 'btn small', onclick: () => stake(b, 'لا') }, 'لا')));
        } else {
          const pred = h('input', { placeholder: 'توقّعك (رقم)', inputmode: 'numeric' });
          out.push(h('div', { class: 'rulerow' }, pred, h('button', { class: 'btn small', onclick: () => stake(b, pred.value) }, 'حجز')));
        }
      }
      // القفل مش هو الدفع: أول ما يتقفل، نفس المكان بيطلب الإجابة على طول
      if (chair && b.status === 'open') {
        out.push(h('button', { class: 'btn small ghost', onclick: async () => {
          await run(async () => { await backend.betClose(b.id); betsData = await backend.betsList(); }, 'اتقفل — اكتب الإجابة تحت عشان النقاط تتدفع');
          render();
        } }, 'اقفل الرهان (مش بيدفع)'));
      }
      if (chair && (b.status === 'open' || b.status === 'closed')) {
        const waiting = b.status === 'closed';
        const ans = h('input', { placeholder: waiting ? 'الإجابة الصحيحة (مثال: نعم)' : 'الإجابة الصحيحة', value: '' });
        if (waiting) setTimeout(() => { try { ans.focus(); } catch { /* مش مهم */ } }, 30);
        out.push(h('div', { class: waiting ? 'form' : 'rulerow' },
          waiting ? h('label', {}, 'مقفول ومستني النتيجة — اكتب الإجابة وسجّلها، وهنا اللي بيدفع النقاط') : null,
          ans,
          h('button', { class: 'btn' + (waiting ? '' : ' small'), onclick: async () => {
            await run(async () => { const r = await backend.betSettle(b.id, ans.value); betsData = await backend.betsList(); toast('اتسجلت النتيجة — كسبانين: ' + ((r && r.winners) || 0)); }, 'اتسجلت النتيجة');
            render();
          } }, waiting ? 'سجّل النتيجة وادفع' : 'سجّل النتيجة'),
          h('button', { class: 'btn small ghost', onclick: async () => { await run(async () => { await backend.betVoid(b.id); betsData = await backend.betsList(); }, 'اتلغى الرهان ورجعت الحجوزات'); render(); } }, 'إلغاء')));
      }
    }
    return out;
  }
  async function stake(b, prediction) {
    const amount = Number(prompt('تحجز كام نقطة؟ (من 5 لـ 50)', String(betForm.amount || 5)));
    if (!amount) return;
    await run(async () => { await backend.betStake(b.id, prediction, amount); betsData = await backend.betsList(); }, 'اتحجز توقعك');
    render();
  }

  // ===== الهوية: جدول مقفول، رئيس المجلس بس بيقراه، وكل قراءة بتتسجل =====
  let idStatus = null, idView = null, idAudit = null, idForm = { name: '', phone: '', email: '' };
  function identityTab() {
    const out = [];
    const chair = !!(backend.isChair && backend.isChair());
    const me = backend.me() || {};
    if (idStatus == null) {
      out.push(note('لحظة…'));
      backend.identityStatus().then(s => { idStatus = s || { onFile: false }; render(); }).catch(() => { idStatus = { onFile: false }; });
    } else {
      out.push(note(idStatus.onFile
        ? 'بياناتك ما حدش بيشوفها غير رئيس المجلس، وكل مرة يفتحها بتتسجل.'
        : 'بياناتك لسه مش محفوظة. اكتبها مرة واحدة، وما حدش بيشوفها غير رئيس المجلس.'));
    }
    if (!chair) {
      const nm = h('input', { placeholder: 'الاسم الحقيقي', value: idForm.name });
      const ph = h('input', { placeholder: 'رقم التليفون', inputmode: 'tel', value: idForm.phone });
      const em = h('input', { placeholder: 'البريد', value: idForm.email || me.email || '' });
      out.push(h('div', { class: 'form' }, nm, ph, em,
        h('button', { class: 'btn', onclick: async () => {
          const ok = await run(async () => {
            await backend.saveIdentity({ realName: nm.value, phone: ph.value, email: em.value });
            idStatus = await backend.identityStatus();
          }, 'اتحفظت هويتك');
          idForm = { name: '', phone: '', email: '' };
          if (ok) render();
        } }, (idStatus && idStatus.onFile) ? 'حدّث هويتي' : 'احفظ هويتي')));
      return out;
    }
    if (!Array.isArray(backend.members)) {
      out.push(note('لحظة…'));
      Promise.resolve().then(() => run(async () => { await backend.loadMembers(); render(); }));
      return out;
    }
    out.push(h('h3', {}, 'هويات الأعضاء'),
      note('كل مرة تضغط «اقرأ الهوية» بتتسجل في السجل: مين قرأ، هوية مين، وإمتى.'));
    for (const m of backend.members) {
      out.push(h('div', { class: 'row' },
        h('span', {}, m.pseudonym, m.role === 'chair' ? ' (رئيس المجلس)' : ''),
        h('button', { class: 'btn small ghost', onclick: async () => {
          await run(async () => { const r = await backend.identityRead(m.id); idView = Object.assign({ id: m.id }, r); }, '');
          render();
        } }, 'اقرأ الهوية')));
      if (idView && idView.id === m.id) {
        out.push(h('div', { class: 'card' }, idView.onFile
          ? h('div', {},
              h('div', {}, 'الاسم الحقيقي: ' + idView.realName),
              h('div', {}, 'التليفون: ' + idView.phone),
              h('div', {}, 'البريد: ' + idView.email),
              note('القراءة دي اتسجلت في السجل دلوقتي.'))
          : note('مالوش هوية محفوظة — عضو قديم، لسه ما كمّلهاش من عنده.')));
      }
    }
    out.push(h('h3', {}, 'سجل قراءات الهوية'),
      h('button', { class: 'btn small', onclick: async () => { await run(async () => { idAudit = await backend.identityAudit(); }, ''); render(); } }, 'اعرض السجل'));
    for (const a of (idAudit || [])) out.push(h('div', { class: 'row' }, h('span', {}, (a.reader || '—') + ' قرأ هوية ' + (a.target || '—')), h('span', { class: 'meta' }, fmt(a.at))));
    return out;
  }

  // سطر النسخة: للرئيس بس، في آخر «الإدارة»
  const versionLine = () => h('p', { class: 'hint ver' }, 'نسخة الموقع: ', h('span', { dir: 'ltr', style: 'display:inline-block' }, appVersion()));

  let secretChair = 'init';
  function adminTab(v) {
    const out = [];
    // مهمة اليوم: كمال يكتب النهارده أو أي يوم جاي من هنا
    if (dailyUp == null) {
      out.push(note('لحظة…'));
      backend.dailyUpcoming().then(r => { dailyUp = r || { tasks: [] }; render(); }).catch(() => { dailyUp = { tasks: [] }; });
    } else {
      const today = dailyUp.today || '';
      const dayIn = h('input', { type: 'date', value: dailyForm.day || today, min: today });
      const txtIn = h('input', { placeholder: 'نص مهمة اليوم', value: dailyForm.text });
      // سعرين بس زي الطلبات (قرار أحمد): مهمة صغيرة ٥، كبيرة ١٥ — مفيش رقم حر
      const ptsRow = h('div', { class: 'prices' }, ...PRICES.map(p => h('button', {
        class: 'btn small' + (Number(dailyForm.points) === p.value ? '' : ' ghost'),
        onclick: () => { dailyForm.points = p.value; render(); },
      }, p.label)));
      out.push(h('h3', {}, 'مهمة اليوم'),
        h('div', { class: 'form' }, h('label', {}, 'اكتب مهمة أي يوم (النهارده أو جاي)'), dayIn, txtIn, ptsRow,
          h('button', { class: 'btn', onclick: async () => {
            const ok = await run(async () => { await backend.dailySetDay(dayIn.value, txtIn.value, dailyForm.points); dailyUp = await backend.dailyUpcoming(); refreshDaily(); }, 'اتحفظت المهمة');
            if (ok) { dailyForm = { day: '', text: '', points: 5 }; render(); }
          } }, 'احفظ')));
      const rows = (dailyUp.tasks || []);
      if (!rows.length) out.push(note('مفيش مهام مكتوبة للأيام الجاية.'));
      for (const t of rows) {
        out.push(h('div', { class: 'row' },
          h('span', {}, t.day),
          h('span', { class: 'meta' }, t.text.slice(0, 60) + ' • ' + t.points + ' نقطة'),
          h('button', { class: 'btn small ghost', onclick: () => { dailyForm = { day: t.day, text: t.text, points: t.points }; render(); } }, 'تعديل')));
      }
    }

    // المهام السرية: العرض ما بيوصلش للعضو غير بعد موافقة رئيس المجلس
    out.push(h('h3', {}, 'المهام السرية المستنية موافقتك'),
      note('العرض بيقف هنا لحد ما توافق. قبل موافقتك ما بيوصلش للعضو، وما بيظهرش على اللوحة. والشكاوى اللي بتوصل من صاحب مهمة بعد التسليم بتحتاج حكمك انت.'));
    if (!backend.secretChairList) {
      out.push(note('المهمة السرية بتشتغل على الحساب الحقيقي بس.'));
    } else {
      if (secretChair === 'init') {
        secretChair = 'loading';
        backend.secretChairList().then(l => { secretChair = l || []; render(); }).catch(() => { secretChair = 'error'; render(); });
      }
      if (secretChair === 'loading') out.push(note('لحظة…'));
      else if (secretChair === 'error') out.push(h('div', { class: 'card' },
        h('div', {}, 'مش عارفين نجيب العروض المستنية. جرّب تاني.'),
        h('button', { class: 'btn small', onclick: () => { secretChair = 'init'; render(); } }, 'جرّب تاني')));
      else if (!secretChair.length) out.push(note('مفيش عروض مستنية موافقتك.'));
      for (const m of (Array.isArray(secretChair) ? secretChair : [])) {
        const disputed = m.status === 'disputed';
        out.push(h('div', { class: 'card' },
          h('div', { class: 'cardhead' }, h('b', {}, m.author + ' → ' + m.target),
            h('span', { class: 'st' }, (disputed ? 'شكوى • ' : '') + m.price + ' نقطة')),
          h('div', {}, m.text),
          h('div', { class: 'meta' }, disputed
            ? 'سلّم ' + fmt(m.deliveredAt) + ' • اعترض ' + fmt(m.disputedAt)
            : (m.attempt > 1 ? ('محاولة رقم ' + m.attempt) : 'أول عرض') + (m.authorBalance != null ? (' • رصيد صاحب المهمة ' + m.authorBalance + ' نقطة') : '')),
          m.deadlineAt ? h('div', { class: 'meta' }, 'المدة: لحد ' + fmt(m.deadlineAt)) : null,
          disputed && m.disputeReason ? note('سبب الاعتراض: ' + m.disputeReason) : null,
          disputed
            ? h('div', { class: 'rulerow' },
                h('button', { class: 'btn small', onclick: () => {
                  const why = prompt('ملاحظة الحكم (اختياري)؟');
                  if (why === null) return;
                  run(async () => { await backend.secretChairRule(m.id, true, why); secretChair = 'init'; render(); }, 'النقاط نزلت رصيد المنفّذ');
                } }, 'النقاط للمنفّذ'),
                h('button', { class: 'btn small ghost', onclick: () => {
                  const why = prompt('ملاحظة الحكم (اختياري)؟');
                  if (why === null) return;
                  run(async () => { await backend.secretChairRule(m.id, false, why); secretChair = 'init'; render(); }, 'النقاط رجعت لصاحب المهمة');
                } }, 'رجّع النقاط لصاحبها'))
            : h('div', { class: 'rulerow' },
                h('button', { class: 'btn small', onclick: () => run(async () => { await backend.secretChairDecide(m.id, true); secretChair = 'init'; render(); }, 'وافقت — العرض راح للعضو') }, 'موافق'),
                h('button', { class: 'btn small ghost', onclick: () => {
                  const why = prompt('سبب الرفض (اختياري)؟');
                  if (why === null) return;
                  run(async () => { await backend.secretChairDecide(m.id, false, why); secretChair = 'init'; render(); }, 'اترفض');
                } }, 'ارفض'))));
      }
    }

    out.push(h('h3', {}, 'دعوات الدخول'), h('button', { class: 'btn small', onclick: async () => { await run(async () => { const c = await backend.newInviteCode(); const link = `${location.origin}${location.pathname}?invite=${c}`; navigator.clipboard?.writeText(link).catch(() => { }); render(); }, 'نُسخ رابط الدعوة (يعمل مرة واحدة)'); } }, 'إنشاء رابط دعوة'));
    for (const i of v.invites.slice(0, 8)) out.push(h('div', { class: 'row' }, h('code', {}, i.code), h('span', { class: 'meta' }, i.usedBy ? 'مستخدم' : 'متاح'), i.usedBy ? null : h('button', { class: 'btn small ghost', onclick: () => navigator.clipboard?.writeText(`${location.origin}${location.pathname}?invite=${i.code}`).then(() => toast('نُسخ الرابط')) }, 'نسخ')));
    // أعضاء المقهى: رئيس المجلس يعمل كلمة مرور جديدة ويبعتها للعضو بنفسه
    out.push(h('h3', {}, 'أعضاء المقهى'),
      note('أي تغيير هنا محتاج كلمتك الحالية، وبيتسجل في السجل.'));
    // ملاحظة: membersList دالة RPC (مش مصفوفة)، فالقائمة المحمّلة بتتخزن في members
    if (!Array.isArray(backend.members)) {
      out.push(note('لحظة…'));
      Promise.resolve().then(() => run(async () => { await backend.loadMembers(); render(); }));
    } else if (!backend.members.filter(m => !m.deleted).length) {
      out.push(note('مفيش أعضاء تانيين غيرك.'));
    } else {
      for (const m of backend.members.filter(m => !m.deleted)) {
        // صف رئيس المجلس نفسه: مفيش تعطيل ومفيش حذف — ما يقفلش نفسه برّه
        const isChair = m.role === 'chair';
        const state = m.deleted ? ' — محذوف' : (m.disabled ? ' — معطّل' : '');
        out.push(h('div', { class: 'row' },
          h('span', {}, m.pseudonym, isChair ? ' (رئيس المجلس)' : '', state),
          h('span', { class: 'meta' }, `${m.name} • ${m.points} نقطة • ${m.solved} مهمة`),
          ...(isChair ? [] : [
            h('button', { class: 'btn small ghost', onclick: () => run(async () => { await backend.setMemberDisabled(m.id, !m.disabled); render(); }, m.disabled ? 'رجع يفتح تاني' : 'اتعطّل، ما يقدرش يدخل') }, m.disabled ? 'تفعيل' : 'تعطيل'),
            h('button', { class: 'btn small ghost', onclick: () => {
              const typed = prompt(`حذف نهائي لـ «${m.pseudonym}»؟\nاكتب الاسم المستعار بالحرف للتأكيد:`);
              if (typed == null) return;
              if (typed.trim() !== m.pseudonym) { toast('الاسم مش مطابق — ما اتحذفش حاجة.', true); return; }
              run(async () => { await backend.deleteMember(m.id, typed.trim()); render(); }, 'اتحذف نهائيًا');
            } }, 'حذف نهائي')]),
          h('button', { class: 'btn small ghost', onclick: () => {
            const pw = prompt(`كلمة مرور جديدة لـ ${m.pseudonym}؟\nاكتب كلمة مرورك إنت (رئيس المجلس) للتأكيد:`);
            if (pw == null) return;
            run(async () => { await backend.resetMemberPassword(m.id, pw); render(); }, 'اتعملت كلمة مرور جديدة');
          } }, 'كلمة مرور جديدة')));
      }
    }
    if (backend.lastPassword) {
      const lp = backend.lastPassword;
      out.push(h('div', { class: 'card' },
        h('b', {}, `كلمة المرور الجديدة لـ ${lp.pseudonym}`),
        h('code', { class: 'big', dir: 'ltr' }, lp.password),
        note('هتظهر مرة واحدة بس. انسخها وابعتها للعضو بنفسك (واتساب أو أي طريقة تفضّلها).'),
        h('div', { class: 'rulerow' },
          h('button', { class: 'btn small', onclick: () => { navigator.clipboard?.writeText(lp.password).then(() => toast('نُسخت كلمة المرور')).catch(() => toast('النسخ مش متاح، اكتبها بإيدك', true)); } }, 'نسخ كلمة المرور'),
          h('button', { class: 'btn small ghost', onclick: () => { backend.lastPassword = null; render(); } }, 'إخفاء'))));
    }
    out.push(h('h3', {}, `النزاعات (${v.disputes.length})`));
    if (!v.disputes.length) out.push(note('مفيش نزاعات.'));
    for (const r of v.disputes) {
      const when = h('input', { type: 'datetime-local' }), share = h('input', { type: 'number', min: 1, placeholder: 'حصة المجيب', inputmode: 'numeric' });
      out.push(card(r,
        h('div', { class: 'answer' }, h('b', {}, 'الطلب من: '), r.requesterName, ' • ', h('b', {}, 'المجيب: '), r.solverName),
        h('div', { class: 'answer' }, h('b', {}, 'الإجابة: '), r.answer || '—'),
        r.rejectReason ? h('div', { class: 'answer' }, h('b', {}, 'سبب الرفض: '), r.rejectReason) : null,
        h('div', { class: 'answer' }, h('b', {}, r.disputeBy === 'requester' || r.disputeBy === 'me' ? 'اعتراض صاحب الطلب: ' : 'اعتراض المجيب: '), r.disputeReason),
        r.meeting ? note(`الاجتماع: ${fmt(r.meeting.at)}`) : h('div', { class: 'abox' }, when, h('button', { class: 'btn small', onclick: () => act('scheduleMeeting', { id: r.id, at: when.value ? new Date(when.value).getTime() : NaN }, 'حُدد الموعد') }, 'تحديد موعد الاجتماع')),
        h('div', { class: 'rulerow' },
          h('button', { class: 'btn small', onclick: () => act('ruleDispute', { id: r.id, outcome: 'solver' }, 'حُكم للمجيب') }, 'الحكم للمجيب'),
          h('button', { class: 'btn small', onclick: () => act('ruleDispute', { id: r.id, outcome: 'requester' }, 'حُكم لصاحب الطلب') }, 'الحكم لصاحب الطلب')),
        h('div', { class: 'abox' }, share, h('button', { class: 'btn small ghost', onclick: () => act('ruleDispute', { id: r.id, outcome: 'split', solverShare: Number(share.value) }, 'حُكم بالتقسيم') }, 'تقسيم'))));
    }
    out.push(versionLine());
    return out;
  }

  // لا نعيد بناء شاشة الدخول مع كل تحديث من الخادم: إعادة البناء أثناء الكتابة تمسح ما كتبه المستخدم
  let authShown = false, recoveryShown = false;
  backend.subscribe(() => {
    refreshDaily();
    refreshWeekly();
    if (!backend.me()) {
      el.auth.hidden = false; el.sheet.hidden = true;
      // لينك استعادة كلمة المرور يصل بعد أول رسم للشاشة، فلازم نعرض شاشة كلمة المرور الجديدة
      if (!authShown || (backend.recovery && !recoveryShown)) { authShown = true; recoveryShown = !!backend.recovery; renderAuth(); }
    } else { el.auth.hidden = true; authShown = false; recoveryShown = false;
      // ما نعيدش بناء الشاشة وإنت بتكتب في خانة، وإلا القلم يقف في أول السطر
      const a = document.activeElement;
      const typing = a && el.body.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName);
      if (!typing) render();
    }
    hooks.onChange?.();
  });
  $('sheetClose').addEventListener('click', () => api.close());
  const api = {
    toast, tickWaiter, startWaiterIntro, waiterMenu: () => { api.close(); hooks.nav?.(false); showMenu(); },
    // الكلام مع أي حد من الطقم: الباب واحد، وكل واحد بيتكلم بأسلوبه
    talkTo(who) {
      api.close(); hooks.nav?.(false);
      showService(VOICES[who] ? who : 'waiter');
    },
    // عدّاد الإشعارات للشريط العلوي برّه اللوحة
    notifications() { const v = backend.view(); seen = seen || loadSeen(); return backend.me() ? newCounts(v) : { mine: 0, tasks: 0 }; },
    // أول مرة بس: افتح صفحة التعريف لوحده عشان الزائر الجديد يفهم المكان قبل أي حاجة
    maybeIntro() {
      const meId = backend.me() && backend.me().id;
      if (meId && introFor && introFor !== meId) { introShown = false; }   // عضو تاني: نعيد من الأول
      if (meId) introFor = meId;
      if (introShown || !backend.me()) return;
      loadPrivate(true);   // نعرف الدعوات المعلّقة قبل ما نور تتكلم
      if (!el.sheet.hidden) return;
      introShown = true;
      startWaiterIntro();
    },
    start() {
      if (backend.me()) el.auth.hidden = true; else { authShown = true; renderAuth(); }
      // النادل يستقبل العضو أول ما جلسته تجهز (الجلسة بتترجع بعد لحظة من تحميل الصفحة)
      const t = setInterval(() => { if (introShown || !backend.me()) return; clearInterval(t); api.maybeIntro(); }, 500);
    },
    open(t) { if (wMode === 'tour' || wMode === 'guideInvite') endGuide(); el.sheet.hidden = false; document.body.classList.add('sheet-open'); if (wBubble) wBubble.classList.add('behind'); hooks.nav?.(true); if (!t && !introSeen()) t = 'intro'; if (t) goTab(t); else { clearInterval(chatTimer); clearInterval(loungeTimer); chatTimer = loungeTimer = null; chat = null; render(); } hooks.onOpen?.(); },
    close() { clearInterval(chatTimer); clearInterval(loungeTimer); chatTimer = loungeTimer = null; chat = null; el.sheet.hidden = true; document.body.classList.remove('sheet-open'); if (wBubble) wBubble.classList.remove('behind'); hooks.onClose?.(); }, isOpen: () => !el.sheet.hidden,
  };
  // خطّاف للاختبار الآلي بس (e2e=1 في العنوان) — ما بيشتغلش في الاستخدام العادي
  if (typeof window !== 'undefined' && /(?:^|[?&])e2e=1(?:&|$)/.test(location.search)) window.__cafeUI = api;
  return api;
}
