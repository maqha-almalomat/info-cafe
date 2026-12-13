// فحص XSS مخزّن: نحط حمولات في سؤال وإجابة ومصدر واسم وشات، وبعدين نفتح الشاشة ونتأكد إنها نص مش كود.
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = new Map();
const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: store });
const stamp = Date.now().toString(36);
const r = await c.signUp(`xss.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
if (!r.session) throw new Error('no session');
const NAME = '<img src=x onerror=__xss=4>';
await c.rpc('cafe_register', { p_name: NAME, p_invite: 'PROBE51', p_pseudonym: `<i>x${stamp}</i>`.slice(0, 20) });
const v = await c.rpc('cafe_view');
console.log('REGISTERED_AS', JSON.stringify(v.me.name), JSON.stringify(v.me.pseudonym));

const Q = '<img src=x onerror="window.__xss=1"> سؤال تجربة أمني: هل ده بيتنفذ؟';
const q = await c.rpc('cafe_qa_ask', { p_text: Q });
console.log('ASKED', q.id);
const list = await c.rpc('cafe_qa_list', { p_limit: 30 });
const target = list.find(x => !x.acceptedAnswerId && !(x.answers || []).length && !x.mine);
const body = '<script>window.__xss=2</script> ' + Array.from({ length: 24 }, (_, i) => 'كلمة' + (i + 1)).join(' ');
const ans = await c.rpc('cafe_qa_answer', { p_question: target.id, p_body: body, p_source: 'javascript:window.__xss=3' });
console.log('ANSWERED', ans.id, 'points', ans.points);
try { await c.rpc('cafe_lounge_send', { p_text: '<img src=x onerror="window.__xss=5"> رسالة تجربة أمنية' }); console.log('LOUNGE ok'); } catch (e) { console.log('LOUNGE failed', e.code); }

const session = JSON.parse(mem.get('info_cafe_session_v1'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const dialogs = [];
page.on('dialog', async d => { dialogs.push(d.message()); await d.dismiss(); });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.evaluateOnNewDocument(s => { try { localStorage.setItem('info_cafe_session_v1', s); localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch {} }, JSON.stringify(session));
await page.goto('https://maqha-almalomat.github.io/info-cafe/?e2e=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => { const a = document.getElementById('auth'); return a && a.hidden; }, { timeout: 60000 });
await new Promise(r => setTimeout(r, 3500));
console.log('VERSION', await page.evaluate(() => document.querySelector('meta[name="app-version"]').content));
await page.evaluate(() => window.__cafeUI.open('qa'));
await new Promise(r => setTimeout(r, 3000));
const res = await page.evaluate(() => ({
  xss: typeof window.__xss === 'undefined' ? 'none' : window.__xss,
  imgs: document.querySelectorAll('#sheetBody img').length,
  scripts: document.querySelectorAll('#sheetBody script').length,
  literalQuestion: document.getElementById('sheetBody').innerText.includes('<img src=x'),
  who: document.getElementById('sheetWho').innerText,
}));
console.log('QA_VIEW', JSON.stringify(res));
// تبويب الدردشة العامة كمان
await page.evaluate(() => window.__cafeUI.open('lounge'));
await new Promise(r => setTimeout(r, 3500));
const res2 = await page.evaluate(() => ({
  xss: typeof window.__xss === 'undefined' ? 'none' : window.__xss,
  imgs: document.querySelectorAll('#sheetBody img').length,
  literal: document.getElementById('sheetBody').innerText.includes('<img src=x'),
}));
console.log('LOUNGE_VIEW', JSON.stringify(res2));
console.log('DIALOGS', JSON.stringify(dialogs));
await page.screenshot({ path: '/downloads/xss-01.png' });
await browser.close();
console.log('DONE');
