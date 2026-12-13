import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
await page.goto('http://127.0.0.1:8766/index.html', { waitUntil: 'domcontentloaded' });
await new Promise(r => setTimeout(r, 6000));
const txt = await page.evaluate(() => document.body.innerText.slice(0, 200).replace(/\n+/g, ' | '));
const ver = await page.evaluate(() => document.querySelector('meta[name="app-version"]')?.content);
console.log('VERSION', ver);
console.log('TEXT', txt);
console.log('ERRORS', JSON.stringify(errs.slice(0, 5)));
await page.screenshot({ path: '/downloads/local-run.png' });
await browser.close();
