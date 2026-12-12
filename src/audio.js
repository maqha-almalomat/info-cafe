// صوت النادل.
// الملفات بتتحط في مجلد audio/ بأسماء waiter-1.mp3, waiter-2.mp3, ...
// لو الملف مش موجود، بنكمل من غير صوت بهدوء (مفيش أخطاء في الكونسول تزعج).
// المتصفحات بتمنع التشغيل التلقائي، فالصوت بيتشغّل بعد دوسة من اللاعب بس.

const base = new URL('../audio/', import.meta.url);
const cache = new Map();
let current = null;

function make(n) {
  const a = new Audio();
  a.preload = 'none';
  a.src = new URL(`waiter-${n}.mp3`, base).href;
  a.addEventListener('error', () => { /* مفيش ملف: نسكت */ }, { once: true });
  return a;
}

// يشغّل صوت الخطوة رقم n. بيرجّع true لو نجح يبدأ.
export async function playStep(n) {
  stopVoice();
  try {
    if (!cache.has(n)) cache.set(n, make(n));
    const a = cache.get(n);
    a.currentTime = 0;
    current = a;
    await a.play();
    return true;
  } catch {
    current = null;
    return false;      // مفيش ملف أو المتصفح رفض — عادي
  }
}

export function stopVoice() {
  if (!current) return;
  try { current.pause(); current.currentTime = 0; } catch { /* مش مهم */ }
  current = null;
}
