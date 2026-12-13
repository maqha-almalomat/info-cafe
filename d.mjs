import puppeteer from 'puppeteer-core';
const BASE = 'https://maqha-almalomat.github.io/info-cafe/';
const A = { email: 'sec76.a@info-cafe-test.invalid', name: 'تجربة ٧٦', alias: 'تجربة ٧٦', phone: '01000000121', invite: 'SEC76A' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.createBrowserContext();
const p = await ctx.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await p.evaluateOnNewDocument(() => { try { localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch { } });
p.on('pageerror', e => console.log('PAGEERROR', String(e.message).slice(0, 160)));
p.on('response', async r => { if (r.url().includes('/rest/v1/rpc/') && r.status() >= 400) console.log('RPCFAIL', r.url().split('/rpc/')[1], (await r.text().catch(() => '')).slice(0, 200)); });
const shot = async n => { await p.screenshot({ path: '/downloads/' + n + '.png' }); console.log('shot', n); };
const phase = process.argv[2];
try {
  if (phase === 'run') {
    await p.goto(BASE + '?e2e=1&invite=' + A.invite, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('#auth .authbox', { timeout: 30000 }); await sleep(600);
    await p.evaluate(() => { [...document.querySelectorAll('#auth .seg button')].find(x => x.textContent.includes('دعوة')).click(); });
    await sleep(400);
    const i = await p.$$('#auth input');
    await i[0].type(A.name); await i[1].type(A.alias); await i[2].type(A.email); await i[3].type('TestPass123!'); await i[4].type(A.phone);
    await p.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'إنشاء حساب').click(); });
    await p.waitForFunction(() => window.__cafeUI && document.getElementById('auth').hidden, { timeout: 90000 });
    await sleep(3000);
    console.log('VERSION', await p.evaluate(() => (document.querySelector('meta[name=app-version]') || {}).content));
    console.log('CHIP', await p.evaluate(() => { const d = document.getElementById('daily'); return { hidden: d.hidden, text: d.textContent }; }));
    console.log('PTS0', await p.evaluate(() => document.getElementById('pts').textContent));
    await shot('dt-01-cafe-chip');
    // الشريحة بتفتح لوحة المهام
    await p.evaluate(() => document.getElementById('daily').click());
    await sleep(3000);
    console.log('BOARD', (await p.evaluate(() => document.getElementById('sheetBody').innerText)).slice(0, 260));
    await shot('dt-02-board-card');
    await p.evaluate(() => { const b = [...document.querySelectorAll('#sheetBody button')].find(x => x.textContent.trim() === 'خلصتها'); if (!b) throw new Error('no claim'); b.click(); });
    await sleep(4000);
    console.log('PTS1', await p.evaluate(() => document.getElementById('pts').textContent));
    await shot('dt-03-claimed');
    // إعادة تحميل: الشريحة لازم تقول خلصت
    await p.goto(BASE + '?e2e=1', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__cafeUI && document.getElementById('auth').hidden, { timeout: 90000 });
    await sleep(3500);
    console.log('CHIP2', await p.evaluate(() => { const d = document.getElementById('daily'); return { hidden: d.hidden, text: d.textContent }; }));
    await shot('dt-04-after-reload');
    // بند ٥: الوضع الخفيف
    await p.evaluate(() => { document.getElementById('hudMoreBtn').click(); });
    await sleep(600);
    const liteTxt = await p.evaluate(() => document.getElementById('goLite').textContent);
    console.log('LITE_BTN', liteTxt);
    await p.evaluate(() => document.getElementById('goLite').click());
    await sleep(6000);
    console.log('LITE_AFTER', await p.evaluate(() => ({ btn: document.getElementById('goLite').textContent, lite: localStorage.getItem('info_cafe_lite_v1') })));
    await shot('dt-05-lite');
  }
} finally { await browser.close(); }
