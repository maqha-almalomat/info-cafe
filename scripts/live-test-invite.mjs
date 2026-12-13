// اختبار حي: عضو عادي يعمل دعوة، حد يسجل بيها، يجاوب أول إجابة، والعشرة تروح للي دعا.
import puppeteer from 'puppeteer-core';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { m, s: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) } }; };
const stamp = Date.now().toString(36);
const mk = () => { const x = mem(); return { x, c: new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: x.s }) }; };
const check = (label, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`);
const pts = async c => (await c.rpc('cafe_view')).points;

const A = mk();
await A.c.signUp(`inv-a.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
await A.c.rpc('cafe_register', { p_name: `داعي تجربة ${stamp}`, p_invite: 'PROBE51', p_pseudonym: `داعي ${stamp}`.slice(0, 18) });
check('عضو عادي سجل', true);

let code = null;
try { code = await A.c.rpc('cafe_create_invite'); check('عضو عادي عمل دعوة', !!code, String(code)); }
catch (e) { check('عضو عادي عمل دعوة', false, (e && e.code) || e.message); }

if (code) {
  const B = mk();
  await B.c.signUp(`inv-b.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  await B.c.rpc('cafe_register', { p_name: `مدعو تجربة ${stamp}`, p_invite: code, p_pseudonym: `مدعو ${stamp}`.slice(0, 18) });
  check('مدعو سجل برابط العضو', true);
  const list = await B.c.rpc('cafe_qa_list', { p_limit: 30 });
  const q = list.find(x => !x.acceptedAnswerId && !(x.answers || []).length);
  const before = await pts(A.c);
  const body = Array.from({ length: 25 }, (_, i) => 'كلمة' + (i + 1)).join(' ');
  const ans = await B.c.rpc('cafe_qa_answer', { p_question: q.id, p_body: body });
  check('المدعو جاوب أول إجابة (١٠ له)', ans.points === 10, JSON.stringify(ans));
  const after = await pts(A.c);
  check('الداعي خد ١٠ نقاط دعوة ناجحة', after === before + 10, `${before} → ${after}`);

  // صاحب الدعوة في قاعدة البيانات هو العضو نفسه مش المدير
  // والمدير ما اتغيرش رصيده
  const chairBefore = await B.c.rpc('cafe_leaderboard');
  console.log('LEADERBOARD', JSON.stringify((chairBefore || []).slice(0, 4)));
}

// لقطة للواجهة العامة من غير أي حساب
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await page.goto('https://maqha-almalomat.github.io/info-cafe/', { waitUntil: 'domcontentloaded' });
await new Promise(r => setTimeout(r, 4000));
console.log('VERSION', await page.evaluate(() => document.querySelector('meta[name="app-version"]').content));
console.log('GUEST_TEXT', (await page.evaluate(() => document.body.innerText)).slice(0, 220).replace(/\n+/g, ' | '));
await page.screenshot({ path: '/downloads/guest-01-signin.png' });
await browser.close();
console.log('DONE');
