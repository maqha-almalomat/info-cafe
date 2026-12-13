import puppeteer from 'puppeteer-core';
const BASE = 'https://maqha-almalomat.github.io/info-cafe/';
const PW = 'TestPass123!';
const M = { email: 'sec73.m@info-cafe-test.invalid', name: 'عضو ٧٣', alias: 'عضو التجربة ٧٣', phone: '01000000101', invite: 'SEC73A' };
const C = { email: 'sec73.c@info-cafe-test.invalid', name: 'كرسي ٧٣', alias: 'كرسي التجربة ٧٣', phone: '01000000102', invite: 'SEC73B' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
async function page0() {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(() => { try { localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch { } });
  p.on('pageerror', e => console.log('PAGEERROR', String(e.message).slice(0, 160)));
  return p;
}
async function signedIn(p) { await p.waitForFunction(() => window.__cafeUI && document.getElementById('auth').hidden, { timeout: 90000 }); await sleep(1500); }
async function signup(p, a) {
  await p.goto(BASE + '?e2e=1&invite=' + a.invite, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#auth .authbox', { timeout: 30000 }); await sleep(600);
  await p.evaluate(() => { [...document.querySelectorAll('#auth .seg button')].find(x => x.textContent.includes('دعوة')).click(); });
  await sleep(400);
  const i = await p.$$('#auth input');
  await i[0].type(a.name); await i[1].type(a.alias); await i[2].type(a.email); await i[3].type(PW); await i[4].type(a.phone);
  await p.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'إنشاء حساب').click(); });
  await signedIn(p);
}
async function signin(p, a) {
  await p.goto(BASE + '?e2e=1', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#auth .authbox', { timeout: 30000 }); await sleep(500);
  const i = await p.$$('#auth input');
  await i[0].type(a.email); await i[1].type(PW);
  await p.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'دخول').click(); });
  await signedIn(p);
}
const openTab = async (p, id) => { await p.evaluate(id => window.__cafeUI.open(id), id); await sleep(2500); };
async function dismiss(p) { for (let k = 0; k < 3; k++) { const c = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'ليس الآن'); if (b) { b.click(); return true; } return false; }); if (!c) break; await sleep(600); } await sleep(300); }
const LBL = process.argv[3] || 'x';
const shot = async (p, n) => { await p.screenshot({ path: '/downloads/' + n + '-' + LBL + '.png' }); console.log('shot', n + '-' + LBL); };
const phase = process.argv[2];
try {
  if (phase === 'signup') {
    for (const a of [M, C]) { const p = await page0(); await signup(p, a); console.log(a.alias, await p.evaluate(() => document.getElementById('who').textContent)); await p.close(); }
  }
  if (phase === 'member') {
    const p = await page0(); await signin(p, M);
    await openTab(p, 'card'); await dismiss(p);
    await shot(p, 'rk-card');
    console.log('CARD', (await p.evaluate(() => document.getElementById('sheetBody').innerText)).slice(0, 400));
    await openTab(p, 'order'); await dismiss(p);
    await shot(p, 'rk-order');
    console.log('ORDER', (await p.evaluate(() => document.getElementById('sheetBody').innerText)).slice(0, 300));
    await p.close();
  }
  if (phase === 'chair') {
    const p = await page0(); await signin(p, C);
    await openTab(p, 'admin'); await dismiss(p); await sleep(1500);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('مهمة اليوم')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(p, 'rk-daily-form');
    console.log('ADMIN', (await p.evaluate(() => document.getElementById('sheetBody').innerText)).slice(0, 400));
    await p.close();
  }
} finally { await browser.close(); }
