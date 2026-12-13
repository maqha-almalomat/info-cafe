import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const url = fs.readFileSync('/tmp/prev.txt', 'utf8').trim();
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [w, h, tag] of [[320, 3000, '320'], [390, 3400, '390'], [1280, 2200, '1280']]) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 90000 });
  await new Promise(r => setTimeout(r, 3500));
  const frames = page.frames();
  console.log(tag, 'frames', frames.length);
  const frame = frames.find(f => f !== page.mainFrame() && /files\.instinct/.test(f.url()) === false) || frames[frames.length - 1];
  let txt = '';
  try { txt = await frame.evaluate(() => document.body.innerText); } catch (e) { txt = 'ERR ' + e.message; }
  console.log(tag, 'has13', txt.includes('١٣ مدخلًا'), 'count', (txt.match(/المصدر:/g) || []).length, 'len', txt.length);
  await page.screenshot({ path: `/downloads/file-qa-${tag}.png`, fullPage: true });
  await page.close();
}
await browser.close();
console.log('done');
