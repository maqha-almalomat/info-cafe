// service worker بسيط: بيخلي الموقع يتثبت كتطبيق ويفتح لو النت فصل.
// سياسة التخزين: «الشبكة الأول» لكل حاجة من نفس الموقع، والكاش بديل لو النت قطع.
// كده أي تحديث بننشره بيوصل فورًا وما بنخدمش نسخة قديمة. طلبات Supabase ما بتتخزنش خالص.
const VERSION = 'info-cafe-v5';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'src/boot.js', 'src/config.js', 'src/domain.js', 'src/main.js', 'src/media.js',
  'src/store.js', 'src/supabase.js', 'src/three.js', 'src/ui.js', 'src/world.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'src/audio.js', 'src/voices.js',
  'audio/waiter-1.mp3',   // الباقي بيتحمّل عند الطلب
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Supabase وغيره: شبكة بس، مفيش كاش
  const url2 = new URL(req.url);
  // الملفات الثابتة (مشهد/صوت/صور/خطوط): من الكاش الأول وبعدين الشبكة — أسرع بكتير في الزيارات المتكررة
  if (/\.(?:glb|mp3|webp|png|jpg|jpeg|woff2)$/.test(url2.pathname)) {
    e.respondWith((async () => {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') { const c = await caches.open(VERSION); c.put(req, res.clone()); }
      return res;
    })());
    return;
  }
  // صفحة/سكربت/ستايل: من الشبكة دايمًا مع تجاهل كاش المتصفح، عشان أي تحديث يوصل فورًا
  const isCode = req.mode === 'navigate' || /\.(?:js|css|html)$/.test(url2.pathname) || url2.pathname.endsWith('/');
  e.respondWith((async () => {
    try {
      const res = await fetch(req, isCode ? { cache: 'no-store' } : undefined);
      if (res && res.ok && res.type === 'basic') {
        const c = await caches.open(VERSION);
        c.put(req, res.clone());
      }
      return res;
    } catch {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const shell = await caches.match('index.html');
        if (shell) return shell;
      }
      throw new Error('offline');
    }
  })());
});
