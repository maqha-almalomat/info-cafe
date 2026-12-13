
import { createBackend } from './store.js';
import { createUI } from './ui.js';
import { staffName } from './voices.js';

const $ = id => document.getElementById(id);
let storage = null; try { storage = window.localStorage; storage.getItem('x'); } catch { storage = null; }
const backend = createBackend(storage);
// الوضع الخفيف: اختيار المستخدم، أو تلقائيًا لو الشبكة ضعيفة/موفّر بيانات
const LITE_KEY = 'info_cafe_lite_v1';
let lite = false; try { lite = localStorage.getItem(LITE_KEY) === '1'; } catch { /* التخزين غير متاح */ }
try {
  const conn = navigator.connection || {};
  if (!lite && (conn.saveData || /^(slow-2g|2g|3g)$/.test(conn.effectiveType || ''))) lite = true;
} catch { /* المتصفح مش بيدعم */ }
// المشهد بيتحمّل بعد الدخول بس: شاشة التسجيل مش محتاجة three.js ولا المجسمات (أول تحميل أخف بكتير)
let SPOTS = {};
let worldBooting = false;
const world = {
  ready: false, lite, renderer: null,
  frame() {}, move() {}, look() {}, teleport() {}, setQuality() {}, resize() {},
  nearest() { return null; }, waiterAnchor() { return null; },
  setWaiterTalking() {}, focusWaiter() {},
};
async function bootWorld() {
  if (worldBooting || world.ready) return;
  worldBooting = true;
  try {
    const m = await import('./world.js');
    SPOTS = m.SPOTS;
    Object.assign(world, m.createWorld($('stage'), { lite }), { ready: true });
    // سطر التلميح بيسمّي الناس اللي في القاعة (الأسماء من ملف الأصوات)
    const names = ['waiter', 'waitress', 'manager'].map(w => staffName(w)).filter(Boolean);
    if (names.length) $('tip').textContent = 'اقترب من ' + names.join(' أو ') + '، أو من لوحة المهام';
    $('qual').value = 'medium';
  } catch (e) {
    worldBooting = false;
    console.error('تعذّر تحميل المشهد', e);
  }
}
const keys = new Set(); const touch = { f: 0, s: 0 };
let near = null;

const ui = createUI(backend, { onChange: updateHud, onOpen: () => { $('hud').classList.add('dim'); $('waiterFab').hidden = true; }, onClose: () => { $('hud').classList.remove('dim'); $('waiterFab').hidden = !backend.me(); }, setWaiterTalking: on => { world.setWaiterTalking?.(on); $('use').classList.toggle('bub-hidden', on); $('tip').classList.toggle('bub-hidden', on); }, focusWaiter: () => world.focusWaiter?.(), nav: on => $('hud').classList.toggle('nav-on', on),
  playerPos: () => ({ x: world.player ? world.player.x : 0, z: world.player ? world.player.z : 0 }),
  waiterWalkTo: (x, z) => world.waiterWalkTo?.(x, z),
  waiterGoHome: () => world.waiterGoHome?.(),
  nearestTable: () => world.nearestTable?.(),
  seatAt: i => world.seatAt?.(i),
  anchorFor: who => world.staffAnchor?.(who),
  worldReady: () => !!world.ready,
  focusManager: () => world.focusManager?.(),
  focusStaff: who => world.focusStaff?.(who),
  focusStaffAt: (who, from) => world.focusStaffAt?.(who, from),
  snapToStaff: who => world.focusStaff?.(who, true),
  standUp: () => world.standUp?.(),
  waiterSpotAtTable: i => world.waiterSpotAtTable?.(i),
  setTableBadge: (i, t) => world.setTableBadge?.(i, t) });
ui.start();

// مهمة اليوم على شاشة المقهى نفسها: سبب إن العضو يرجع كل يوم.
// الشريحة بتفتح لوحة المهام، وبتتحوّل «خلصتها» أول ما يقبضها.
async function refreshDailyChip() {
  const el = $('daily');
  if (!el) return;
  if (!backend.me()) { el.hidden = true; return; }
  try {
    const d = await backend.dailyToday();
    if (!d || !d.text) { el.hidden = true; return; }
    el.hidden = false;
    el.classList.toggle('done', !!d.mine);
    el.textContent = d.mine ? '✓ مهمة اليوم خلصت' : `☀️ مهمة اليوم: ${d.text} — ${d.points} نقطة`;
  } catch { el.hidden = true; }
}
$('daily').addEventListener('click', () => { ui.open('board'); });
setInterval(refreshDailyChip, 60000);

function updateHud() {
  const me = backend.me(); $('hud').hidden = !me; $('mobile').hidden = !me;
  $('waiterFab').hidden = !me;
  if (me) {
    bootWorld();
    refreshDailyChip();
    const rank = backend.rank ? backend.rank() : '';
    // على الموبايل: الاسم المستعار + كلمة الدور بس (من غير نقط قبلها)، والرتبة تتحول للبوب أب
    const roleWord = me.role === 'chair' ? 'رئيس' : 'عضو';
    // الرتبة والدور بيكتبوا نفس الكلمة («عضو») — بنكتبها مرة واحدة بس
    const rankTxt = String(rank || '').trim();
    // «عضو جديد» فيها كلمة «عضو» برضه، فبنعتبرها تكرار
    const dupWord = !!rankTxt && (rankTxt === roleWord || rankTxt === 'رئيس المجلس' || rankTxt.indexOf(roleWord + ' ') === 0);
    const nameSpan = document.createElement('span'); nameSpan.className = 'who-name'; nameSpan.textContent = me.pseudonym || me.name;
    const rankSpan = document.createElement('span'); rankSpan.className = 'who-rank'; rankSpan.textContent = rankTxt ? ' • ' + rankTxt : '';
    // الدور بيفضل في who-role دايمًا (الموبايل بيعرضه هو وبس، والرتبة مخفية هناك)
    const roleSpan = document.createElement('span'); roleSpan.className = 'who-role'; roleSpan.textContent = ' • ' + roleWord;
    const roleLong = document.createElement('span'); roleLong.className = 'who-role-long';
    roleLong.textContent = dupWord ? '' : (me.role === 'chair' ? ' • رئيس المجلس' : ' • عضو');
    $('who').replaceChildren(nameSpan, rankSpan, roleSpan, roleLong);
    $('pts').textContent = backend.points() + ' نقطة';
    const pr = backend.presence ? backend.presence() : null, box = $('present');
    const names = pr && pr.members ? pr.members.map(m => (m.me ? 'أنت' : m.pseudonym)) : [];
    if (pr && pr.count > 0) {
      box.hidden = false;
      box.textContent = pr.mode === 'names' && names.length ? `في المقهى (${pr.count}): ` + names.join('، ') : `${pr.count} في المقهى الآن`;
    } else box.hidden = true;
    const unread = backend.chat ? backend.chat().unread : 0;
    const nn = ui.notifications ? ui.notifications() : null;
    if (nn) {
      const myBtn = $('myBtn');   // القائمة الجانبية اتشالت — بنحدّث لو موجود
      if (myBtn) { myBtn.textContent = '📋 طلباتي' + (nn.mine ? ` (${nn.mine})` : ''); myBtn.classList.toggle('gold', nn.mine > 0); }
    }
    const chatBtn = $('goChats');
    if (chatBtn) { chatBtn.textContent = unread ? `💬 الدردشة (${unread})` : '💬 الدردشة'; chatBtn.classList.toggle('gold', unread > 0); }
  }
  ui.maybeIntro?.();
}

const interact = () => {
  if (ui.isOpen() || !backend.me()) return;
  if (near === 'board') { ui.open('board'); return; }
  if (near) ui.talkTo?.(near);   // أي حد من الطقم: بيفتح كلامه هو
};
$('use').addEventListener('click', interact);
// $('goWaiter').addEventListener('click', () => { ui.waiterMenu(); });
$('waiterFab').addEventListener('click', () => { ui.waiterMenu(); });
// $('goBoard').addEventListener('click', () => { world.teleport('board'); });
$('logout').addEventListener('click', () => { ui.close(); backend.signOut(); });
$('qual').addEventListener('change', e => world.setQuality(e.target.value));
const liteBtn = $('goLite');
if (liteBtn) {
  if (world.lite) liteBtn.textContent = '⚡ الوضع الخفيف شغّال';
  liteBtn.addEventListener('click', () => {
    try { localStorage.setItem(LITE_KEY, world.lite ? '0' : '1'); } catch { /* التخزين غير متاح */ }
    location.reload();
  });
}
// $('myBtn').addEventListener('click', () => ui.open('mine'));
// $('goChats').addEventListener('click', () => ui.open('chats'));
// $('goRank').addEventListener('click', () => ui.open('rank'));
// $('goLounge').addEventListener('click', () => ui.open('lounge'));
// $('goCard').addEventListener('click', () => ui.open('card'));

addEventListener('keydown', e => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; keys.add(e.code); if (e.code === 'KeyE') interact(); if (e.code === 'Escape') ui.close(); });
addEventListener('keyup', e => keys.delete(e.code));

// النظر بالسحب (ماوس ولمس)
const stage = $('stage'); let drag = null;
stage.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); });
stage.addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; world.look((e.clientX - drag.x) * 0.005, (e.clientY - drag.y) * 0.005); drag.x = e.clientX; drag.y = e.clientY; });
const endDrag = e => { if (drag && e.pointerId === drag.id) drag = null; };
stage.addEventListener('pointerup', endDrag); stage.addEventListener('pointercancel', endDrag);

// أزرار الحركة للموبايل (الضغط المطول ميحددش نص ولا يفتح قائمة المتصفح)
for (const [id, f, s] of [['mFwd', 1, 0], ['mBack', -1, 0], ['mLeft', 0, -1], ['mRight', 0, 1]]) {
  const b = $(id); const on = e => { e.preventDefault(); touch.f = f; touch.s = s; }; const off = () => { touch.f = 0; touch.s = 0; };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
  b.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  b.addEventListener('selectstart', e => e.preventDefault());
}
// أي قائمة ضغط مطول على المسرح أو الأزرار تتقفل
addEventListener('contextmenu', e => { if (e.target.closest('#stage, #mobile, #hud, button, .waiter-bub')) e.preventDefault(); });
stage.addEventListener('selectstart', e => e.preventDefault());

// قائمة التفاصيل في الشريط العلوي (الموبايل) — بحماية لو الصفحة نسخة قديمة
const moreBtn = $('hudMoreBtn'), moreBox = $('hudMore');
if (moreBtn && moreBox) {
  moreBtn.addEventListener('click', e => { e.stopPropagation(); moreBox.classList.toggle('open'); });
  addEventListener('click', e => { if (!e.target.closest('#hudMore, #hudMoreBtn')) moreBox.classList.remove('open'); });
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (backend.me() && !ui.isOpen()) {
    let f = touch.f, s = touch.s;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1; if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD')) s += 1; if (keys.has('KeyA')) s -= 1;
    if (keys.has('ArrowLeft')) world.look(-1.6 * dt, 0); if (keys.has('ArrowRight')) world.look(1.6 * dt, 0);
    if (f || s) world.move(Math.max(-1, Math.min(1, f)), Math.max(-1, Math.min(1, s)), dt);
    const n = world.nearest();
    if (n !== near) { near = n; $('use').hidden = !n; $('use').textContent = n ? SPOTS[n].label : ''; $('tip').textContent = n ? 'اضغط E أو الزر' : 'اقترب من النادل أو من لوحة المهام'; }
  }
  if (!document.hidden) world.frame(dt);   // مش بنرسم في الخلفية
  ui.tickWaiter?.(world.waiterAnchor ? world.waiterAnchor() : null);
  requestAnimationFrame(loop);
}
updateHud(); requestAnimationFrame(loop);

// عدّاد أداء اختياري (يظهر لو فتحت الموقع بـ ?perf=1) — عشان نقيس FPS على جهاز حقيقي
if (/[?&]perf=1/.test(location.search)) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;bottom:8px;inset-inline-end:8px;z-index:9999;background:rgba(0,0,0,.75);color:#7fff9f;font:12px/1.4 monospace;padding:6px 8px;border-radius:8px;pointer-events:none;white-space:pre;direction:ltr;text-align:left';
  document.body.append(box);
  let n = 0, t0 = performance.now();
  const tick = () => {
    n++; const dt = performance.now() - t0;
    if (dt >= 500) {
      const r = world.renderer, info = r && r.info ? r.info.render : null;
      box.textContent = `${(n * 1000 / dt).toFixed(1)} fps\n${info ? info.calls : 0} calls\n${info ? info.triangles : 0} tri\npr ${r ? r.getPixelRatio().toFixed(2) : 0}`;
      n = 0; t0 = performance.now();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// PWA: تسجيل الـservice worker عشان الموقع يتثبت كتطبيق ويفتح لو النت فصل
if ('serviceWorker' in navigator) {
  const startSW = () => {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // نسخة جديدة مسكت الصفحة: نعمل reload واحد بس عشان التحديث يظهر من غير ما حد يعمل حاجة
      if (!hadController || window.__swReloaded) return;
      window.__swReloaded = true; location.reload();
    });
    navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' })
      .then(reg => reg.update())
      .catch(() => { /* مش حرج: الموقع بيفضل شغال عادي */ });
  };
  // الموديول ممكن يشتغل بعد ما حدث load يكون خلص (boot.js بيحمّله متأخر)
  if (document.readyState === 'complete') startSW();
  else addEventListener('load', startSW, { once: true });
}
