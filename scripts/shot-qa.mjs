// لقطات شاشة لصفحة الأسئلة وشريحة تحدي الأسبوع على الموقع الحي (بحساب تجريبي).
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const d = JSON.parse(fs.readFileSync('/tmp/qa-test-state.json', 'utf8'));
const URL = 'https://maqha-almalomat.github.io/info-cafe/?e2e=1';
const OUT = '/downloads';

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });

// جلسة الحساب التجريبي: نسجّل الدخول عبر العميل ثم نضع الرموز في التخزين
const { SupabaseClient } = await import('../src/supabase.js');
const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import('../src/config.js');
const mem = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) } });
await c.signInWithPassword(d.A.email, 'TestPass123!');
const session = JSON.parse(mem.get('info_cafe_session_v1'));

await page.evaluateOnNewDocument(s => { try { localStorage.setItem('info_cafe_session_v1', s); localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch {} }, JSON.stringify(session));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => { const a = document.getElementById('auth'); return a && a.hidden; }, { timeout: 60000 });
await new Promise(r => setTimeout(r, 3500));
const ver = await page.evaluate(() => document.querySelector('meta[name="app-version"]').content);
console.log('VERSION', ver);
await page.screenshot({ path: `${OUT}/qa-01-home-weekly.png` });

await page.evaluate(() => window.__cafeUI.open('qa'));
await new Promise(r => setTimeout(r, 2500));
await page.screenshot({ path: `${OUT}/qa-02-tab-top.png` });
const info = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('#sheetTabs .tab')].map(t => t.textContent.trim()).slice(0, 8), body: document.getElementById('sheetBody').innerText.slice(0, 600) }));
console.log(JSON.stringify(info, null, 1));
// انزل لكارت سؤال فيه إجابات
await page.evaluate(() => { const b = document.getElementById('sheetBody'); b.scrollTop = b.scrollHeight * 0.45; });
await new Promise(r => setTimeout(r, 800));
await page.screenshot({ path: `${OUT}/qa-03-questions.png` });
await page.evaluate(() => { const b = document.getElementById('sheetBody'); b.scrollTop = b.scrollHeight; });
await new Promise(r => setTimeout(r, 800));
await page.screenshot({ path: `${OUT}/qa-04-bottom.png` });
await browser.close();
console.log('done');
