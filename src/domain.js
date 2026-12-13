// منطق الكافيه: المستخدمون والدعوات والنقاط (دفتر معاملات) ودورة الطلب والنزاعات.
// دوال نقية تعدّل الحالة الممرَّرة وتُلقي CafeError عند مخالفة القواعد. لا تعتمد على المتصفح.

export const CONFIG = {
  SITE_CUT_PERCENT: 0,       // قرار أحمد: مفيش نسبة للموقع — المجيب ياخد السعر كامل
  INITIAL_POINTS: 0,         // الأعضاء الجدد يبدأوا من صفر (قرار أحمد) — يكسبوا من المهام
  DECISION_DAYS: 3,          // مهلة قرار صاحب الطلب بعد التسليم، وبعدها يُقبل تلقائيًا
  REJECT_RESPONSE_DAYS: 3,   // مهلة مقدم الإجابة للاعتراض على الرفض
  DISPUTE_WINDOW_DAYS: 10,   // مهلة "الإجابة غلط" بعد القبول
  MIN_PRICE: 5,
  MAX_TEXT: 1500,
};
export const DAY = 86400000;
export const BOOTSTRAP_CODE = 'FOUNDER';

// الدردشة الخاصة لكل طلب (المرحلة 1). نفس الأرقام في cafe_config داخل قاعدة البيانات.
export const CHAT = {
  MAX_LEN: 400,        // أقصى طول للرسالة الواحدة
  RATE_PER_10MIN: 20,  // أقصى عدد رسائل من عضو واحد في 10 دقائق
  POLL_MS: 4000,       // كل قد إيه نسأل الخادم عن رسائل جديدة والدردشة مفتوحة
};
// الحالات التي تكون فيها الدردشة مفتوحة: طلب أخذه عضو وسابه أو خلص لسه
// (مفتوح بلا مجيب = مفيش حد تتكلم معاه، ومنتهي = الكلام انتهى).
export const CHAT_STATUSES = ['claimed', 'delivered', 'rejected', 'disputed', 'accepted'];

// لوحة الإنجاز (المرحلة 2): أوزان الترتيب — غيّر الأرقام من هنا فقط.
// النتيجة = (طلبات حلّها × SOLVED) + (نسبة القبول % × ACCEPT_RATE) + (نقاط كسبها من المهام × POINTS)
// مثال: SOLVED=10 يعني كل طلب حلّه يساوي 10 نقط، ACCEPT_RATE=0.5 يعني كل 1% قبول يساوي 0.5،
// POINTS=0.2 يعني كل 10 نقط كسبها من المهام تساوي 2. كبّر SOLVED لو عايز «اللي بيحل كتير» فوق.
export const LEADERBOARD = {
  SOLVED: 10,
  ACCEPT_RATE: 0.5,
  POINTS: 0.2,
};

// الرتب (قرار أحمد): رتبتين بس — «عضو» عند 50، و«من أهل المكان» عند 300.
// الرتبة على اللي العضو كسبه فعلاً (مستحقات مهام + منح)، مش على رصيده الحالي،
// عشان لو صرف نقاطه ما ينزلش رتبة. «عضو جديد» هي حالة البداية قبل 50.
export const RANKS = [
  { at: 300, label: 'من أهل المكان' },
  { at: 50, label: 'عضو' },
];
export const START_RANK = 'عضو جديد';
export function rankOf(earned) {
  const e = Number(earned || 0);
  for (const r of RANKS) if (e >= r.at) return r.label;
  return START_RANK;
}
// أقل رتبة أعلى من الرقم الحالي (أو null لو وصل الأعلى)
export function nextRank(earned) {
  const e = Number(earned || 0);
  const up = RANKS.slice().sort((a, b) => a.at - b.at);
  for (const r of up) if (e < r.at) return r;
  return null;
}

// أسعار المهام (قرار أحمد): صغيرة 5، كبيرة 15
export const PRICES = [
  { value: 5, label: 'مهمة صغيرة (5)' },
  { value: 15, label: 'مهمة كبيرة (15)' },
];

// نسبة القبول (%) لعميل: اللي قبل من اللي سلّم، أو null لو لسه ما سلّمش
const acceptRateOf = m => (Number(m.delivered) > 0 ? Math.round((Number(m.accepted) * 100) / Number(m.delivered)) : null);

export function leaderboardScore(m) {
  const rate = acceptRateOf(m);
  return Number(m.solved || 0) * LEADERBOARD.SOLVED
    + (rate === null ? 0 : rate * LEADERBOARD.ACCEPT_RATE)
    + Number(m.pointsEarned || 0) * LEADERBOARD.POINTS;
}

// صفوف لوحة الإنجاز مرتّبة: النتيجة، ثم عدد ما حلّه، ثم نسبة القبول، ثم النقاط
// (الأسماء المستعارة فقط — الدالة تنسى أي اسم حقيقي إن وصله)
export function leaderboardRows(members) {
  return (members || []).map(m => {
    const rate = acceptRateOf(m);
    return { id: m.id, pseudonym: m.pseudonym, me: !!m.me, chair: !!m.chair, joinedAt: m.joinedAt,
      solved: Number(m.solved || 0), delivered: Number(m.delivered || 0), accepted: Number(m.accepted || 0),
      pointsEarned: Number(m.pointsEarned || 0), rate, score: leaderboardScore(m) };
  }).sort((a, b) => b.score - a.score || b.solved - a.solved
    || ((b.rate === null ? -1 : b.rate) - (a.rate === null ? -1 : a.rate))
    || b.pointsEarned - a.pointsEarned
    || String(a.pseudonym || '').localeCompare(String(b.pseudonym || ''), 'ar'));
}

export class CafeError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, msg) => { throw new CafeError(code, msg); };

export const STATUS_LABELS = {
  open: 'مفتوح', claimed: 'قيد البحث', delivered: 'بانتظار قرارك', accepted: 'مقبول (مهلة الاعتراض)',
  rejected: 'مرفوض', disputed: 'نزاع', final: 'نهائي', resolved: 'حُسم بقرار', cancelled: 'ملغي',
};

export function emptyState() { return { v: 1, seq: 0, users: {}, invites: {}, requests: {}, meetings: {}, ledger: [] }; }
export function initState() {
  const s = emptyState();
  s.invites[BOOTSTRAP_CODE] = { code: BOOTSTRAP_CODE, role: 'chair', createdBy: null, usedBy: null };
  return s;
}

const nextId = (s, p) => `${p}${++s.seq}`;
const getUser = (s, id) => s.users[id] || fail('NO_USER', 'المستخدم غير موجود.');
const getReq = (s, id) => s.requests[id] || fail('NO_REQUEST', 'الطلب غير موجود.');
const needChair = (s, id) => { if (getUser(s, id).role !== 'chair') fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); };
const log = (r, type, by, now, extra = {}) => r.history.push({ at: now, type, by, ...extra });
const cleanText = (t, min, label) => {
  const v = String(t ?? '').trim();
  if (v.length < min) fail('BAD_TEXT', `${label} قصير جدًا.`);
  if (v.length > CONFIG.MAX_TEXT) fail('BAD_TEXT', `${label} أطول من ${CONFIG.MAX_TEXT} حرفًا.`);
  return v;
};

// ---------- النقاط (دفتر معاملات: من حساب إلى حساب) ----------
export function balance(s, account) {
  let b = 0;
  for (const e of s.ledger) { if (e.to === account) b += e.amount; if (e.from === account) b -= e.amount; }
  return b;
}
export function transfer(s, from, to, amount, reason, requestId, now) {
  if (!Number.isInteger(amount) || amount <= 0) fail('BAD_AMOUNT', 'مقدار النقاط غير صالح.');
  if (from !== 'mint' && balance(s, from) < amount) fail('NO_POINTS', 'رصيد النقاط غير كافٍ.');
  s.ledger.push({ id: nextId(s, 't'), from, to, amount, reason, requestId: requestId || null, at: now });
}
export const mintedTotal = s => s.ledger.filter(e => e.from === 'mint').reduce((a, e) => a + e.amount, 0);
export const holdingsTotal = s => {
  const accounts = new Set(['site', ...Object.keys(s.users), ...Object.keys(s.requests).map(id => `escrow:${id}`)]);
  let t = 0; for (const a of accounts) t += balance(s, a); return t;
};

// ---------- الحسابات والدعوات ----------
export function createInvite(s, actor, { code }, now) {
  needChair(s, actor);
  const c = String(code || '').trim().toUpperCase();
  if (c.length < 6) fail('BAD_CODE', 'رمز الدعوة قصير.');
  if (s.invites[c]) fail('CODE_EXISTS', 'الرمز مستخدم من قبل.');
  s.invites[c] = { code: c, role: 'member', createdBy: actor, usedBy: null, createdAt: now };
  return s.invites[c];
}
export function registerUser(s, { name, inviteCode }, now) {
  const n = String(name || '').trim();
  if (n.length < 2 || n.length > 30) fail('BAD_NAME', 'الاسم من 2 إلى 30 حرفًا.');
  if (Object.values(s.users).some(u => u.name.toLowerCase() === n.toLowerCase())) fail('NAME_TAKEN', 'الاسم مستخدم.');
  const inv = s.invites[String(inviteCode || '').trim().toUpperCase()];
  if (!inv) fail('BAD_INVITE', 'رابط الدعوة غير صالح.');
  if (inv.usedBy) fail('INVITE_USED', 'رابط الدعوة استُخدم من قبل.');
  const u = { id: nextId(s, 'u'), name: n, role: inv.role, createdAt: now, stats: { solved: 0, rejectionsMade: 0, acceptsMade: 0 } };
  s.users[u.id] = u; inv.usedBy = u.id;
  // الأعضاء الجدد من صفر (قرار أحمد): مفيش حركة بقيمة صفر في الدفتر
  if (CONFIG.INITIAL_POINTS > 0) transfer(s, 'mint', u.id, CONFIG.INITIAL_POINTS, 'grant', null, now);
  return u;
}

// ---------- دورة الطلب ----------
export function postRequest(s, actor, { text, price }, now) {
  getUser(s, actor);
  const t = cleanText(text, 5, 'نص الطلب');
  if (!Number.isInteger(price) || price < CONFIG.MIN_PRICE) fail('BAD_PRICE', 'السعر لازم يكون رقمًا صحيحًا موجبًا.');
  if (balance(s, actor) < price) fail('NO_POINTS', 'رصيدك لا يكفي لهذا السعر.');
  const r = { id: nextId(s, 'r'), requesterId: actor, text: t, price, status: 'open', createdAt: now, claimedBy: null, answer: null, history: [] };
  s.requests[r.id] = r;
  transfer(s, actor, `escrow:${r.id}`, price, 'hold', r.id, now);
  log(r, 'posted', actor, now);
  return r;
}
export function cancelRequest(s, actor, { id }, now) {
  const r = getReq(s, id);
  if (r.requesterId !== actor) fail('FORBIDDEN', 'ليس طلبك.');
  if (r.status !== 'open') fail('BAD_STATE', 'لا يمكن الإلغاء بعد أخذ الطلب.');
  transfer(s, `escrow:${r.id}`, actor, r.price, 'refund', r.id, now);
  r.status = 'cancelled'; log(r, 'cancelled', actor, now);
}
export function claimRequest(s, actor, { id }, now) {
  getUser(s, actor); const r = getReq(s, id);
  if (r.status !== 'open') fail('BAD_STATE', 'الطلب غير متاح.');
  if (r.requesterId === actor) fail('SELF_CLAIM', 'لا يمكنك أخذ طلبك أنت.');
  r.status = 'claimed'; r.claimedBy = actor; r.claimedAt = now; log(r, 'claimed', actor, now);
}
export function releaseClaim(s, actor, { id }, now) {
  const r = getReq(s, id);
  if (r.status !== 'claimed' || r.claimedBy !== actor) fail('BAD_STATE', 'لا يمكنك التخلي عن هذا الطلب.');
  r.status = 'open'; r.claimedBy = null; log(r, 'released', actor, now);
}
export function deliverAnswer(s, actor, { id, text }, now) {
  const r = getReq(s, id);
  if (r.status !== 'claimed' || r.claimedBy !== actor) fail('BAD_STATE', 'لا يمكنك تسليم إجابة لهذا الطلب.');
  r.answer = cleanText(text, 2, 'الإجابة'); r.status = 'delivered'; r.deliveredAt = now; log(r, 'delivered', actor, now);
}
function doAccept(s, r, by, now) { r.status = 'accepted'; r.acceptedAt = now; log(r, 'accepted', by, now); }
export function acceptAnswer(s, actor, { id }, now) {
  const r = getReq(s, id);
  if (r.requesterId !== actor || r.status !== 'delivered') fail('BAD_STATE', 'لا يمكنك قبول هذه الإجابة الآن.');
  doAccept(s, r, actor, now); getUser(s, actor).stats.acceptsMade++;
}
export function rejectAnswer(s, actor, { id, reason }, now) {
  const r = getReq(s, id);
  if (r.requesterId !== actor || r.status !== 'delivered') fail('BAD_STATE', 'لا يمكنك رفض هذه الإجابة الآن.');
  r.rejectReason = cleanText(reason, 3, 'سبب الرفض'); r.status = 'rejected'; r.rejectedAt = now;
  getUser(s, actor).stats.rejectionsMade++; log(r, 'rejected', actor, now);
}
function reopen(s, r, by, now) { r.status = 'open'; r.claimedBy = null; r.answer = null; log(r, 'reopened', by, now); }
export function acceptRejection(s, actor, { id }, now) {
  const r = getReq(s, id);
  if (r.status !== 'rejected' || r.claimedBy !== actor) fail('BAD_STATE', 'لا يمكنك هذا الإجراء.');
  reopen(s, r, actor, now);
}
function openDispute(s, r, by, reason, now) { r.status = 'disputed'; r.disputeBy = by; r.disputeReason = reason; r.disputedAt = now; log(r, 'disputed', by, now); }
export function objectToRejection(s, actor, { id, reason }, now) {
  const r = getReq(s, id);
  if (r.status !== 'rejected' || r.claimedBy !== actor) fail('BAD_STATE', 'لا يمكنك الاعتراض الآن.');
  openDispute(s, r, actor, cleanText(reason, 3, 'سبب الاعتراض'), now);
}
export function reportWrong(s, actor, { id, reason }, now) {
  const r = getReq(s, id);
  if (r.requesterId !== actor || r.status !== 'accepted') fail('BAD_STATE', 'لا يمكنك الإبلاغ الآن.');
  if (now >= r.acceptedAt + CONFIG.DISPUTE_WINDOW_DAYS * DAY) fail('WINDOW_CLOSED', 'انتهت مهلة الاعتراض.');
  openDispute(s, r, actor, cleanText(reason, 3, 'سبب الإبلاغ'), now);
}

// ---------- التسوية ----------
function settle(s, r, solverGross, now) {
  const esc = `escrow:${r.id}`;
  const fee = Math.floor(solverGross * CONFIG.SITE_CUT_PERCENT / 100);
  const net = solverGross - fee;
  if (net > 0) transfer(s, esc, r.claimedBy, net, 'payout', r.id, now);
  if (fee > 0) transfer(s, esc, 'site', fee, 'fee', r.id, now);
  const back = r.price - solverGross;
  if (back > 0) transfer(s, esc, r.requesterId, back, 'refund', r.id, now);
  if (solverGross > 0) getUser(s, r.claimedBy).stats.solved++;
  return { net, fee, back };
}

// ---------- النزاعات (رئيس المجلس) ----------
export function scheduleMeeting(s, actor, { id, at }, now) {
  needChair(s, actor); const r = getReq(s, id);
  if (r.status !== 'disputed') fail('BAD_STATE', 'لا يوجد نزاع على هذا الطلب.');
  if (!Number.isFinite(at)) fail('BAD_TIME', 'موعد غير صالح.');
  const m = { id: nextId(s, 'm'), requestId: r.id, requesterId: r.requesterId, solverId: r.claimedBy, at, createdAt: now };
  s.meetings[m.id] = m; r.meetingId = m.id; log(r, 'meeting', actor, now, { at }); return m;
}
export function ruleDispute(s, actor, { id, outcome, solverShare }, now) {
  needChair(s, actor); const r = getReq(s, id);
  if (r.status !== 'disputed') fail('BAD_STATE', 'لا يوجد نزاع على هذا الطلب.');
  let gross;
  if (outcome === 'solver') gross = r.price;
  else if (outcome === 'requester') gross = 0;
  else if (outcome === 'split') {
    if (!Number.isInteger(solverShare) || solverShare < 1 || solverShare >= r.price) fail('BAD_SHARE', 'حصة مقدم الإجابة لازم تكون بين 1 وأقل من السعر.');
    gross = solverShare;
  } else fail('BAD_OUTCOME', 'قرار غير معروف.');
  const res = settle(s, r, gross, now);
  r.status = 'resolved'; r.ruling = { outcome, gross, ...res, by: actor, at: now }; log(r, 'ruled', actor, now, { outcome });
  return r.ruling;
}

// ---------- مرور الوقت: مهل القبول والرفض والتسوية النهائية ----------
export function tick(s, now) {
  const changed = [];
  for (const r of Object.values(s.requests)) {
    if (r.status === 'delivered' && now >= r.deliveredAt + CONFIG.DECISION_DAYS * DAY) { doAccept(s, r, 'system', r.deliveredAt + CONFIG.DECISION_DAYS * DAY); changed.push(r.id); }
    if (r.status === 'rejected' && now >= r.rejectedAt + CONFIG.REJECT_RESPONSE_DAYS * DAY) { reopen(s, r, 'system', now); changed.push(r.id); }
    if (r.status === 'accepted' && now >= r.acceptedAt + CONFIG.DISPUTE_WINDOW_DAYS * DAY) {
      settle(s, r, r.price, r.acceptedAt + CONFIG.DISPUTE_WINDOW_DAYS * DAY); r.status = 'final'; log(r, 'final', 'system', now); changed.push(r.id);
    }
  }
  return changed;
}

// ---------- العرض: إخفاء الهويات حتى اللقاء ----------
export function viewRequest(s, r, viewer) {
  const chair = s.users[viewer]?.role === 'chair';
  const isReq = r.requesterId === viewer, isSol = r.claimedBy === viewer;
  const v = { id: r.id, text: r.text, price: r.price, status: r.status, createdAt: r.createdAt, deliveredAt: r.deliveredAt, acceptedAt: r.acceptedAt, rejectedAt: r.rejectedAt, mine: isReq, taken: isSol };
  if (isReq || isSol || chair) {
    Object.assign(v, { answer: r.answer, rejectReason: r.rejectReason, disputeBy: r.disputeBy && (chair ? r.disputeBy : (r.disputeBy === viewer ? 'me' : 'other')), disputeReason: r.disputeReason, ruling: r.ruling, meeting: r.meetingId ? s.meetings[r.meetingId] : null });
  }
  if (chair) { v.requesterName = s.users[r.requesterId]?.name; v.solverName = r.claimedBy ? s.users[r.claimedBy]?.name : null; v.history = r.history; }
  return v;
}
export const board = (s, viewer) => Object.values(s.requests).filter(r => r.status === 'open' && r.requesterId !== viewer).sort((a, b) => b.createdAt - a.createdAt).map(r => viewRequest(s, r, viewer));
export const myRequests = (s, viewer) => Object.values(s.requests).filter(r => r.requesterId === viewer).sort((a, b) => b.createdAt - a.createdAt).map(r => viewRequest(s, r, viewer));
export const myTasks = (s, viewer) => Object.values(s.requests).filter(r => r.claimedBy === viewer).sort((a, b) => b.createdAt - a.createdAt).map(r => viewRequest(s, r, viewer));
export const disputes = (s, viewer) => { needChair(s, viewer); return Object.values(s.requests).filter(r => r.status === 'disputed').map(r => viewRequest(s, r, viewer)); };
