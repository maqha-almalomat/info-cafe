// three.js: نسخة محلية من vendor/ أولاً، ثم CDN كبديل.
const CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';
let mod;
try { mod = await import('../vendor/three.module.min.js'); }
catch { try { mod = await import(CDN); } catch { throw new Error('تعذّر تحميل three.js: لا نسخة محلية ولا اتصال بالـCDN.'); } }
export default mod;
