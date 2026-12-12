// اختبار حد المرفقات لكل عضو (بيتظبط مؤقتًا على ملف واحد).
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';
const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const stamp = Date.now().toString(36);
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAA//9k=', 'base64');
const check = (l, ok, x = '') => console.log(`${ok ? 'PASS' : 'FAIL'} — ${l}${x ? ' — ' + x : ''}`);

import fs from 'node:fs';
const FILE = '/tmp/quota.json';
const mode = process.argv[2] || 'run';
const m = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(m) });
let me;
if (mode === 'setup') {
  const res = await c.signUp(`quota.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
  if (!res.session) throw new Error('no session');
  await c.rpc('cafe_register', { p_name: `حصة عضو ${stamp}`, p_invite: 'QUOTA2', p_pseudonym: `حصة ${stamp}` });
  const v0 = await c.rpc('cafe_view');
  me = v0.me.id;
  fs.writeFileSync(FILE, JSON.stringify({ session: JSON.parse(m.get('info_cafe_session_v1')), id: me, stamp }));
  console.log(JSON.stringify({ id: me }));
  process.exit(0);
}
const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
c.setSessionFromTokens(saved.session);
me = saved.id;
const stamp2 = saved.stamp;
const req = await c.rpc('cafe_post_request', { p_text: 'سؤال لحد المرفقات', p_price: 5 });
// لازم يكون معاه نقاط: نطلب من الرئيس لاحقًا، هنا بنرفع بس (الرفع مش محتاج طلب)
const p1 = `${me}/${req.id}/${stamp2}-1.jpg`;
await c.uploadObject('request-media', p1, JPEG, 'image/jpeg');
check('أول ملف اترفع', true);
try {
  const p2 = `${me}/${req.id}/${stamp2}-2.jpg`;
  await c.uploadObject('request-media', p2, JPEG, 'image/jpeg');
  check('الملف التاني مرفوض (حد العضو)', false, 'اترفع!');
} catch (e) {
  check('الملف التاني مرفوض (حد العضو)', true, String(e.message || e).slice(0, 90));
}
try {
  await c.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'image', p_path: `${me}/${req.id}/${stamp2}-3.jpg`, p_mime: 'image/jpeg', p_bytes: 1000, p_duration_ms: null });
  check('ربط ملف زيادة مرفوض برسالة عربية', false, 'اتقبل!');
} catch (e) {
  check('ربط ملف زيادة مرفوض برسالة عربية', e.code === 'MEDIA_QUOTA', `${e.code}: ${e.message}`);
}
console.log(JSON.stringify({ id: me }));
