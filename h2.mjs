import puppeteer from 'puppeteer-core';
const BASE = 'https://maqha-almalomat.github.io/info-cafe/';
const PW = 'TestPass123!';
const A = {
  author: { email: 'sec69.author@info-cafe-test.invalid', name: 'مؤلف ٦٩', alias: 'مؤلف التجربة ٦٩', phone: '01000000071', invite: 'SEC69A' },
  target: { email: 'sec69.target@info-cafe-test.invalid', name: 'هدف ٦٩', alias: 'هدف التجربة ٦٩', phone: '01000000072', invite: 'SEC69B' },
  chair: { email: 'sec69.chair@info-cafe-test.invalid', name: 'كرسي ٦٩', alias: 'كرسي التجربة ٦٩', phone: '01000000073', invite: 'SEC69C' },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
async function newPage() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch { } });
  page.on('pageerror', e => console.log('PAGEERROR', String(e.message).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 160)); });
  page.on('dialog', async d => { await d.accept('مش اللي اتفقنا عليه — ناقص نص الشغل.'); });
  page.on('response', async r => { if (r.url().includes('/rest/v1/rpc/') && r.status() >= 400) console.log('RPCFAIL', r.url().split('/rpc/')[1], r.status(), (await r.text().catch(() => '')).slice(0, 200)); });
  return page;
}
async function signedIn(page) { await page.waitForFunction(() => window.__cafeUI && document.getElementById('auth').hidden, { timeout: 90000 }); await sleep(1500); }
async function signup(page, acct) {
  await page.goto(BASE + '?e2e=1&invite=' + acct.invite, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth .authbox', { timeout: 30000 });
  await sleep(600);
  await page.evaluate(() => { [...document.querySelectorAll('#auth .seg button')].find(x => x.textContent.includes('دعوة')).click(); });
  await sleep(400);
  const i = await page.$$('#auth input');
  await i[0].type(acct.name); await i[1].type(acct.alias); await i[2].type(acct.email); await i[3].type(PW); await i[4].type(acct.phone);
  await page.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'إنشاء حساب').click(); });
  await signedIn(page);
}
async function signin(page, acct) {
  await page.goto(BASE + '?e2e=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth .authbox', { timeout: 30000 });
  await sleep(500);
  const i = await page.$$('#auth input');
  await i[0].type(acct.email); await i[1].type(PW);
  await page.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'دخول').click(); });
  await signedIn(page);
}
const openTab = async (page, id) => { await page.evaluate(id => window.__cafeUI.open(id), id); await sleep(2600); };
async function dismiss(page) {
  for (let k = 0; k < 3; k++) {
    const c = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'ليس الآن'); if (b) { b.click(); return true; } return false; });
    if (!c) break; await sleep(600);
  }
  await sleep(300);
}
const shot = async (page, n) => { await page.screenshot({ path: '/downloads/' + n + '.png' }); console.log('shot', n); };
const body = p => p.evaluate(() => document.getElementById('sheetBody').innerText);
const clickBtn = (page, label) => page.evaluate(l => {
  const b = [...document.querySelectorAll('#sheetBody button')].find(x => x.textContent.trim() === l);
  if (!b) throw new Error('button not found: ' + l);
  b.click();
}, label);

const phase = process.argv[2];
try {
  if (phase === 'signup') {
    for (const k of ['author', 'target', 'chair']) {
      const p = await newPage(); await signup(p, A[k]);
      console.log(k, await p.evaluate(() => document.getElementById('who').textContent));
      await p.close();
    }
  }

  if (phase === 'flow') {
    // ١) المؤلف يعمل مهمة بمدة يومين
    let p = await newPage(); await signin(p, A.author); await openTab(p, 'mission'); await dismiss(p);
    await p.evaluate(() => {
      const l = [...document.querySelectorAll('#sheetBody label.pick')].find(x => x.textContent.includes('هدف التجربة ٦٩'));
      if (!l) throw new Error('target not found');
      l.querySelector('input').click();
    });
    const ins = await p.$$('#sheetBody .form input');
    await ins[0].type('رتّب لي ٥ مصادر عن محامين بني مزار');
    await ins[1].type('40');
    await ins[2].type('2');
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('ابعت مهمة سرية')); if (h) h.scrollIntoView(); });
    await sleep(500);
    await shot(p, 'lc-01-create-with-deadline');
    await clickBtn(p, 'ابعت لرئيس المجلس');
    await sleep(4000);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('عروض بعتها')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(p, 'lc-02-author-card-deadline');
    console.log('AUTHOR', (await body(p)).slice(0, 600));
    await p.close();

    // ٢) رئيس المجلس يوافق
    p = await newPage(); await signin(p, A.chair); await openTab(p, 'admin'); await dismiss(p);
    await sleep(2000);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('المهام السرية')); if (h) h.scrollIntoView(); });
    await sleep(500);
    await shot(p, 'lc-03-chair-approve');
    await clickBtn(p, 'موافق');
    await sleep(3500);
    await p.close();

    // ٣) الهدف يقبل ثم يسلّم
    p = await newPage(); await signin(p, A.target); await openTab(p, 'mission'); await dismiss(p);
    await shot(p, 'lc-04-target-offer-deadline');
    await clickBtn(p, 'اقبل');
    await sleep(4500);
    await shot(p, 'lc-05-target-accepted');
    await clickBtn(p, 'سلّمت');
    await sleep(4000);
    await shot(p, 'lc-06-target-delivered');
    console.log('TARGET', (await body(p)).slice(0, 600));
    await p.close();

    // ٤) شاشة المراجعة عند المؤلف بالعدّاد
    p = await newPage(); await signin(p, A.author); await openTab(p, 'mission'); await dismiss(p);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('عروض بعتها')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(p, 'lc-07-author-review-countdown');
    console.log('REVIEW', (await body(p)).slice(0, 700));
    await p.close();
  }

  if (phase === 'auto') {
    const p = await newPage(); await signin(p, A.author); await openTab(p, 'mission'); await dismiss(p);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('عروض بعتها')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(p, 'lc-08-auto-approved-author');
    console.log('AUTO_AUTHOR', (await body(p)).slice(0, 700));
    await p.close();
  }

  if (phase === 'dispute') {
    // مهمة تانية من غير مدة، لغاية الشكوى
    let p = await newPage(); await signin(p, A.author); await openTab(p, 'mission'); await dismiss(p);
    await p.evaluate(() => {
      const l = [...document.querySelectorAll('#sheetBody label.pick')].find(x => x.textContent.includes('هدف التجربة ٦٩'));
      l.querySelector('input').click();
    });
    const ins = await p.$$('#sheetBody .form input');
    await ins[0].type('اسأل ٣ أعضاء عن سعر الورق في بني مزار');
    await ins[1].type('30');
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('ابعت مهمة سرية')); if (h) h.scrollIntoView(); });
    await sleep(400);
    await shot(p, 'lc-09-create-no-deadline');
    await clickBtn(p, 'ابعت لرئيس المجلس');
    await sleep(3500);
    await p.close();

    p = await newPage(); await signin(p, A.chair); await openTab(p, 'admin'); await dismiss(p);
    await sleep(1800);
    await clickBtn(p, 'موافق');
    await sleep(3000);
    await p.close();

    p = await newPage(); await signin(p, A.target); await openTab(p, 'mission'); await dismiss(p);
    await clickBtn(p, 'اقبل');
    await sleep(4000);
    await clickBtn(p, 'سلّمت');
    await sleep(3500);
    await p.close();

    p = await newPage(); await signin(p, A.author); await openTab(p, 'mission'); await dismiss(p);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('عروض بعتها')); if (h) h.scrollIntoView(); });
    await sleep(500);
    await clickBtn(p, 'اعترض');
    await sleep(4000);
    await shot(p, 'lc-10-author-disputed');
    console.log('DISPUTE_AUTHOR', (await body(p)).slice(0, 600));
    await p.close();

    p = await newPage(); await signin(p, A.chair); await openTab(p, 'admin'); await dismiss(p);
    await sleep(2000);
    await p.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('المهام السرية')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(p, 'lc-11-chair-complaint');
    console.log('CHAIR_COMPLAINT', (await body(p)).slice(0, 700));
    await p.close();
  }
} finally {
  await browser.close();
}
