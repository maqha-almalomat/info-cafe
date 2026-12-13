import puppeteer from 'puppeteer-core';
const BASE = 'https://maqha-almalomat.github.io/info-cafe/';
const PW = 'TestPass123!';
const A = {
  author: { email: 'secret.author@info-cafe-test.invalid', name: 'مؤلف التجربة', alias: 'مؤلف التجربة', phone: '01000000061', invite: 'SEC64A' },
  target: { email: 'secret.target@info-cafe-test.invalid', name: 'هدف التجربة', alias: 'هدف التجربة', phone: '01000000062', invite: 'SEC64B' },
  chair: { email: 'secret.chair@info-cafe-test.invalid', name: 'كرسي التجربة', alias: 'كرسي التجربة', phone: '01000000063', invite: 'SEC64C' },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function newPage(browser) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('info_cafe_intro_seen_v1', '1'); } catch { } });
  page.on('pageerror', e => console.log('PAGEERROR', String(e.message).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  page.on('response', async r => { if (r.url().includes('/rest/v1/rpc/') && r.status() >= 400) console.log('RPCFAIL', r.url().split('/rpc/')[1], r.status(), (await r.text().catch(() => '')).slice(0, 300)); });
  return page;
}

async function signedIn(page) {
  await page.waitForFunction(() => window.__cafeUI && document.getElementById('auth').hidden, { timeout: 90000 });
  await sleep(1500);
}

async function signup(page, acct) {
  await page.goto(BASE + '?e2e=1&invite=' + acct.invite, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth .authbox', { timeout: 30000 });
  await sleep(600);
  await page.evaluate(() => { [...document.querySelectorAll('#auth .seg button')].find(x => x.textContent.includes('دعوة')).click(); });
  await sleep(400);
  const inputs = await page.$$('#auth input');
  await inputs[0].type(acct.name);
  await inputs[1].type(acct.alias);
  await inputs[2].type(acct.email);
  await inputs[3].type(PW);
  await inputs[4].type(acct.phone);
  await page.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'إنشاء حساب').click(); });
  await signedIn(page);
}

async function signin(page, acct) {
  await page.goto(BASE + '?e2e=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth .authbox', { timeout: 30000 });
  await sleep(600);
  const inputs = await page.$$('#auth input');
  await inputs[0].type(acct.email);
  await inputs[1].type(PW);
  await page.evaluate(() => { [...document.querySelectorAll('#auth button.btn')].find(x => x.textContent.trim() === 'دخول').click(); });
  await signedIn(page);
}

const openTab = async (page, id) => { await page.evaluate(id => window.__cafeUI.open(id), id); await sleep(2500); await dismiss(page); };
async function dismiss(page) {
  for (let i = 0; i < 3; i++) {
    const clicked = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'ليس الآن'); if (b) { b.click(); return true; } return false; });
    if (!clicked) break;
    await sleep(700);
  }
  await sleep(400);
}
const shot = async (page, name) => { await page.screenshot({ path: '/downloads/' + name + '.png' }); console.log('shot', name); };
const bodyText = page => page.evaluate(() => document.getElementById('sheetBody').innerText);

const phase = process.argv[2];
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

try {
  if (phase === 'signup') {
    for (const key of ['target', 'chair']) {
      const page = await newPage(browser);
      await signup(page, A[key]);
      const info = await page.evaluate(() => ({ who: document.getElementById('who').textContent, pts: document.getElementById('pts').textContent }));
      console.log(key, JSON.stringify(info));
      await page.close();
    }
  }

  if (phase === 'shots') {
    const page = await newPage(browser);
    await signin(page, A.author);
    await openTab(page, 'mission');
    await sleep(1500); await dismiss(page);
    await page.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('ابعت مهمة سرية')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(page, 'sm-01b-form');
    await page.evaluate(() => {
      const l = [...document.querySelectorAll('#sheetBody label.pick')].find(x => x.textContent.includes('هدف التجربة'));
      l.querySelector('input').click();
    });
    await sleep(300);
    const ins = await page.$$('#sheetBody .form input');
    await ins[0].type('رتّب لي ٥ مصادر عن محامين بني مزار');
    await ins[1].type('40');
    await sleep(300);
    await shot(page, 'sm-02b-filled');
    await page.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('عروض بعتها')); if (h) h.scrollIntoView(); });
    await sleep(700);
    await shot(page, 'sm-03b-sent');
    await page.close();
  }

  if (phase === 'offer') {
    const page = await newPage(browser);
    await signin(page, A.author);
    await openTab(page, 'mission');
    await shot(page, 'sm-01-form');
    console.log('BODY1', (await bodyText(page)).slice(0, 700));
    // اختار العضو: هدف التجربة
    await page.evaluate(() => {
      const labels = [...document.querySelectorAll('#sheetBody label.pick')];
      const l = labels.find(x => x.textContent.includes('هدف التجربة'));
      if (!l) throw new Error('target label not found');
      l.querySelector('input').click();
    });
    await sleep(300);
    const inputs = await page.$$('#sheetBody .form input');
    console.log('FORM_INPUTS', inputs.length);
    await inputs[0].type('رتّب لي ٥ مصادر عن محامين بني مزار');
    await inputs[1].type('40');
    await shot(page, 'sm-02-filled');
    await page.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'ابعت لرئيس المجلس').click(); });
    await sleep(4000);
    await shot(page, 'sm-03-sent');
    console.log('BODY2', (await bodyText(page)).slice(0, 900));
    await page.close();
  }

  if (phase === 'chair') {
    const page = await newPage(browser);
    await signin(page, A.chair);
    await openTab(page, 'admin');
    await sleep(2500);
    console.log('ADMIN', (await bodyText(page)).slice(0, 500));
    await page.evaluate(() => { const h = [...document.querySelectorAll('#sheetBody h3')].find(x => x.textContent.includes('المهام السرية')); if (h) h.scrollIntoView(); });
    await sleep(600);
    await shot(page, 'sm-04-chair-pending');
    await page.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'موافق').click(); });
    await sleep(4000);
    await shot(page, 'sm-05-chair-approved');
    console.log('ADMIN2', (await bodyText(page)).slice(0, 500));
    await page.close();
  }

  if (phase === 'target') {
    const page = await newPage(browser);
    await signin(page, A.target);
    await openTab(page, 'mission');
    await shot(page, 'sm-06-target-offer');
    console.log('TARGET1', (await bodyText(page)).slice(0, 700));
    await page.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'اقبل').click(); });
    await sleep(5000);
    await shot(page, 'sm-07-target-accepted');
    console.log('TARGET2', (await bodyText(page)).slice(0, 700));
    await page.close();
  }

  if (phase === 'refuse') {
    // عرض تاني: المؤلف يبعت، الرئيس يوافق، العضو يعتذر
    const p1 = await newPage(browser);
    await signin(p1, A.author);
    await openTab(p1, 'mission');
    await p1.evaluate(() => {
      const l = [...document.querySelectorAll('#sheetBody label.pick')].find(x => x.textContent.includes('هدف التجربة'));
      l.querySelector('input').click();
    });
    const ins = await p1.$$('#sheetBody .form input');
    await ins[0].type('اسأل ٣ أعضاء عن سعر الورق في بني مزار');
    await ins[1].type('30');
    await p1.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'ابعت لرئيس المجلس').click(); });
    await sleep(3500);
    await p1.close();

    const p2 = await newPage(browser);
    await signin(p2, A.chair);
    await openTab(p2, 'admin');
    await sleep(2000);
    await p2.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'موافق').click(); });
    await sleep(3500);
    await p2.close();

    const p3 = await newPage(browser);
    await signin(p3, A.target);
    await openTab(p3, 'mission');
    await shot(p3, 'sm-08-second-offer');
    await p3.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'اعتذر').click(); });
    await sleep(4000);
    await shot(p3, 'sm-09-target-refused');
    console.log('REFUSED', (await bodyText(p3)).slice(0, 500));
    await p3.close();

    const p4 = await newPage(browser);
    await signin(p4, A.author);
    await openTab(p4, 'mission');
    await shot(p4, 'sm-10-author-refused');
    await p4.evaluate(() => { [...document.querySelectorAll('#sheetBody button.btn')].find(b => b.textContent.trim() === 'ابعت تاني').click(); });
    await sleep(1200);
    await shot(p4, 'sm-11-reoffer-form');
    console.log('REOFFER', (await bodyText(p4)).slice(0, 900));
    await p4.close();
  }
} finally {
  await browser.close();
}
