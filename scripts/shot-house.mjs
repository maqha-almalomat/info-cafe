// لقطة شاشة لأسئلة بيت المقهى على الموقع الحي (حساب تجربة مؤقت، بيتشال بعدها).
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = new Map();
const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: store });
const email = `house.${Date.now().toString(36)}@info-cafe-test.invalid`;
const res = await c.signUp(email, 'TestPass123!');
if (!res.session) throw new Error('no session');
await c.rpc('cafe_register', { p_name: `زائر تجربة ${Date.now().toString(36)}`, p_invite: 'QATMP2', p_pseudonym: 'زائر' + Date.now().toString(36).slice(-3) });
const session = JSON.parse(mem.get('info_cafe_session_v1'));
const v = await c.rpc('cafe_view');
console.log('MEMBER', v.me.id, v.me.name);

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
await page.evaluate(() => window.__cafeUI.open('qa'));
await new Promise(r => setTimeout(r, 2500));
await page.screenshot({ path: '/downloads/house-01-top.png' });
const info = await page.evaluate(() => ({ cards: document.querySelectorAll('#sheetBody .qa-q').length, first: document.querySelector('#sheetBody .qa-q')?.innerText.slice(0, 400) }));
console.log(JSON.stringify(info, null, 1));
await page.evaluate(() => { const b = document.getElementById('sheetBody'); b.scrollTop = b.scrollHeight * 0.5; });
await new Promise(r => setTimeout(r, 700));
await page.screenshot({ path: '/downloads/house-02-mid.png' });
await browser.close();
console.log('DONE');
