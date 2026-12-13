// اختبار حي للتحديث التلقائي: سؤال جديد يظهر من غير reload، والكتابة ما تتمسحش.
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = new Map();
const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: store });
const stamp = Date.now().toString(36);
const email = `refresh.${stamp}@info-cafe-test.invalid`;
const res = await c.signUp(email, 'TestPass123!');
if (!res.session) throw new Error('no session');
await c.rpc('cafe_register', { p_name: `تحديث تجربة ${stamp}`, p_invite: 'PROBE52', p_pseudonym: `تحديث ${stamp}`.slice(0, 18) });
const session = JSON.parse(mem.get('info_cafe_session_v1'));
console.log('MEMBER', email);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
const calls = [];
page.on('request', r => { if (r.url().includes('/rest/v1/rpc/')) calls.push(r.url().split('/rpc/')[1]); });
await page.evaluateOnNewDocument(s => { try { localStorage.setItem('info_cafe_session_v1', s); localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch {} }, JSON.stringify(session));
await page.goto('https://maqha-almalomat.github.io/info-cafe/?e2e=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => { const a = document.getElementById('auth'); return a && a.hidden; }, { timeout: 60000 });
await new Promise(r => setTimeout(r, 3000));
console.log('VERSION', await page.evaluate(() => document.querySelector('meta[name="app-version"]').content));
await page.evaluate(() => window.__cafeUI.open('qa'));
await new Promise(r => setTimeout(r, 2500));
const before = await page.evaluate(() => document.querySelectorAll('#sheetBody .qa-q').length);
console.log('CARDS_BEFORE', before);
// نكتب في خانة الإجابة عشان نتأكد إن التحديث ما يمسحش الكتابة
await page.evaluate(() => { const t = document.querySelector('#sheetBody .qa-q textarea'); if (t) { t.focus(); t.value = 'كلمة مكتوبة'; } });
// سؤال جديد من بره الصفحة تمامًا (زي عضو تاني)
const q = await c.rpc('cafe_qa_ask', { p_text: 'سؤال تجربة للتحديث التلقائي: هل بيظهر لوحده من غير reload؟' });
console.log('POSTED', q.id);
calls.length = 0;
await new Promise(r => setTimeout(r, 32000));
const after = await page.evaluate(() => ({
  cards: document.querySelectorAll('#sheetBody .qa-q').length,
  typed: document.querySelector('#sheetBody .qa-q textarea')?.value ?? null,
  hasNew: document.getElementById('sheetBody').innerText.includes('هل بيظهر لوحده من غير reload'),
}));
console.log('AFTER', JSON.stringify(after));
console.log('RPC_CALLS', JSON.stringify(calls));
await page.screenshot({ path: '/downloads/refresh-01-auto.png' });
await browser.close();
console.log('DONE');
