// الجزء التاني: سؤال جديد يظهر لوحده والزائر مش بيكتب (من غير reload).
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const EMAIL = process.argv[2];
const mem = new Map();
const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: store });
await c.signInWithPassword(EMAIL, 'TestPass123!');
const session = JSON.parse(mem.get('info_cafe_session_v1'));
const marker = 'سؤال فريد ' + Date.now().toString(36);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await page.evaluateOnNewDocument(s => { try { localStorage.setItem('info_cafe_session_v1', s); localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch {} }, JSON.stringify(session));
await page.goto('https://maqha-almalomat.github.io/info-cafe/?e2e=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => { const a = document.getElementById('auth'); return a && a.hidden; }, { timeout: 60000 });
await new Promise(r => setTimeout(r, 3000));
await page.evaluate(() => window.__cafeUI.open('qa'));
await new Promise(r => setTimeout(r, 2500));
const before = await page.evaluate(() => document.querySelectorAll('#sheetBody .qa-q').length);
await c.rpc('cafe_qa_ask', { p_text: marker + ': هل ظهر ده لوحده من غير reload في الشاشة؟' });
const t0 = Date.now();
let seen = false, cards = before;
while (Date.now() - t0 < 40000) {
  await new Promise(r => setTimeout(r, 5000));
  const st = await page.evaluate(m => ({ cards: document.querySelectorAll('#sheetBody .qa-q').length, has: document.getElementById('sheetBody').innerText.includes(m) }), marker);
  cards = st.cards;
  if (st.has) { seen = true; break; }
}
console.log('BEFORE', before, 'AFTER', cards, 'SEEN', seen, 'SECONDS', Math.round((Date.now() - t0) / 1000));
await page.screenshot({ path: '/downloads/refresh-02-auto.png' });
await browser.close();
console.log('DONE');
