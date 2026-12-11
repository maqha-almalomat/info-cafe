const err = document.getElementById('bootError');
const show = m => { err.hidden = false; err.textContent = m; };
if (location.protocol === 'file:') show('افتح الموقع عبر خادم (npx serve أو GitHub Pages أو Netlify)؛ المتصفح لا يحمّل الوحدات من ملف مباشر.');
import('./main.js').catch(e => { console.error(e); show('تعذّر تشغيل التطبيق: ' + (e.message || e)); });
