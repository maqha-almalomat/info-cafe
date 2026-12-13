// لقطة تبويب الرهانات بحساب عضو عادي (أو رئيس لو اتقال) لمعرفة هل هو قابل للاستخدام.
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mode = process.argv[2] || 'member';
const email = process.argv[3];
const mem = new Map();
const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: store });
if (email) await c.signInWithPassword(email, 'TestPass123!');
else {
  const stamp = Date.now().toString(36);
  const r = await c.signUp(`bets.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  if (!r.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: `رهان تجربة ${stamp}`, p_invite: 'PROBE51', p_pseudonym: `رهان ${stamp}`.slice(0, 18) });
  console.log('MEMBER_EMAIL', `bets.${stamp}@info-cafe-test.invalid`);
}
const session = JSON.parse(mem.get('info_cafe_session_v1'));
const v = await c.rpc('cafe_view');
console.log('POINTS', v.points);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.evaluateOnNewDocument(s => { try { localStorage.setItem('info_cafe_session_v1', s); localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch {} }, JSON.stringify(session));
await page.goto('https://maqha-almalomat.github.io/info-cafe/?e2e=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => { const a = document.getElementById('auth'); return a && a.hidden; }, { timeout: 60000 });
await new Promise(r => setTimeout(r, 3000));
console.log('VERSION', await page.evaluate(() => document.querySelector('meta[name="app-version"]').content));
await page.evaluate(() => window.__cafeUI.open('bets'));
await new Promise(r => setTimeout(r, 3000));
const tabs = await page.evaluate(() => [...document.querySelectorAll('#sheetTabs .tab')].map(t => t.textContent.trim()));
console.log('TABS', JSON.stringify(tabs));
const body = await page.evaluate(() => document.getElementById('sheetBody').innerText);
console.log('BETS_BODY', body.slice(0, 500).replace(/\n+/g, ' | '));
const buttons = await page.evaluate(() => [...document.querySelectorAll('#sheetBody button')].map(b => b.textContent.trim()));
console.log('BUTTONS', JSON.stringify(buttons));
await page.screenshot({ path: `/downloads/bets-${mode}.png` });
await browser.close();
console.log('DONE');
