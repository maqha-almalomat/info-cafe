// اختبار حقيقي للصور والفويس مع الطلب على الخادم نفسه.
// التشغيل: node scripts/live-test-media.mjs
// يحتاج: «تأكيد البريد» مقفولًا، ودعوة رئيس مجلس مؤقتة باسم CHAIRTEST5.
// ينشئ ثلاثة حسابات تجريبية — احذفها بعدها بـ supabase/cleanup-media-test.sql
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const stamp = Date.now().toString(36);
const DOMAIN = process.env.LIVE_EMAIL_DOMAIN || 'info-cafe-test.invalid';
const out = [];
const check = (label, ok, extra = '') => { out.push({ label, ok: !!ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`); };
const errCode = e => (e && e.code) || 'NO_CODE';
const newClient = () => new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });

// صورة JPEG صغيرة حقيقية (1×1) — نفس مسار الرفع اللي المتصفح بيستخدمه
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAA//9k=', 'base64');
const VOICE = Buffer.from('GkXfowEAAAAAAAAAAAAAAAAAAAAA', 'base64');   // رأس webm مبدئي (القاعدة تتحقق من الحجم والنوع فقط)

async function account({ name, alias, invite, tag }) {
  const client = newClient();
  const email = `${tag}.${stamp}@${DOMAIN}`;
  const res = await client.signUp(email, 'TestPass123!');
  if (!res.session) throw new Error('لا توجد جلسة من التسجيل: تأكيد البريد مفعّل؟');
  await client.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  const v = await client.rpc('cafe_view');
  return { client, email, id: v.me.id };
}

try {
  const chair = await account({ name: `وسائط رئيس ${stamp}`, alias: `وسائط ر ${stamp}`, invite: 'CHAIRTEST5', tag: 'md-chair' });
  const invA = await chair.client.rpc('cafe_create_invite');
  const invB = await chair.client.rpc('cafe_create_invite');
  const a = await account({ name: `وسائط صاحب ${stamp}`, alias: `وسائط ص ${stamp}`, invite: invA, tag: 'md-a' });
  const b = await account({ name: `وسائط غريب ${stamp}`, alias: `وسائط غ ${stamp}`, invite: invB, tag: 'md-b' });

  const req = await a.client.rpc('cafe_post_request', { p_text: 'المعلومة اللي محتاجها موجودة في صورة، شوفها', p_price: 10 });
  check('الطلب اتنشر', !!req.id, req.id);

  // 1) رفع صورة وربطها بالطلب
  const p1 = `${a.id}/${req.id}/${stamp}-0.jpg`;
  await a.client.uploadObject('request-media', p1, JPEG, 'image/jpeg');
  await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'image', p_path: p1, p_mime: 'image/jpeg', p_bytes: JPEG.length, p_duration_ms: null });
  check('الصورة اترفعت واتربطت بالطلب', true);

  // 2) فويس
  const pv = `${a.id}/${req.id}/${stamp}-v.webm`;
  await a.client.uploadObject('request-media', pv, VOICE, 'audio/webm');
  await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'voice', p_path: pv, p_mime: 'audio/webm', p_bytes: VOICE.length, p_duration_ms: 12000 });
  check('التسجيل الصوتي اترفع واتربط', true);

  // 3) صاحب الطلب يشوف المرفقات وبياخد لينك موقّع شغال
  const list = await a.client.rpc('cafe_request_media', { p_request_id: req.id });
  check('صاحب الطلب يشوف مرفقين', list.length === 2, list.map(m => m.kind).join(','));
  let signInfo = '';
  try {
    const url = await a.client.signedUrl('request-media', list[0].path, 120);
    const img = await fetch(url);
    const bytes = (await img.arrayBuffer()).byteLength;
    signInfo = 'HTTP ' + img.status + ' bytes=' + bytes;
    check('اللينك الموقّع بيرجّع الصورة', img.ok && bytes === JPEG.length, signInfo);
  } catch (e) { signInfo = 'sign error: ' + (e.code || e.message); check('اللينك الموقّع بيرجّع الصورة', false, signInfo); }
  // قراءة مباشرة بالتوكن (بديل اللينك الموقّع لو الإعدادات مش متاحة)
  const tok = a.client.session.access_token;
  const direct = await fetch(`${SUPABASE_URL}/storage/v1/object/request-media/${list[0].path}`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tok } });
  check('القراءة المباشرة بالتوكن شغالة', direct.ok, 'HTTP ' + direct.status + ' ' + (await direct.text()).slice(0, 80));

  // 4) عضو غير طرف لا يقرأ
  let e1 = null;
  try { await b.client.rpc('cafe_request_media', { p_request_id: req.id }); } catch (e) { e1 = e; }
  check('عضو غير طرف ممنوع من المرفقات', errCode(e1) === 'FORBIDDEN', errCode(e1) + ' | ' + String(e1 && e1.message || '').slice(0, 120));
  let e1b = null;
  try { await b.client.signedUrl('request-media', list[0].path, 60); } catch (e) { e1b = e; }
  check('عضو غير طرف ما يقدرش يعمل لينك موقّع', !!e1b, errCode(e1b));

  // 5) رئيس المجلس يقرأ
  const chairList = await chair.client.rpc('cafe_request_media', { p_request_id: req.id });
  check('رئيس المجلس يقرأ المرفقات', chairList.length === 2, chairList.length);

  // 6) الحدود: صورة رابعة، فويس تاني، مسار مش بتاعه
  for (const i of [1, 2]) {
    const p = `${a.id}/${req.id}/${stamp}-${i}.jpg`;
    await a.client.uploadObject('request-media', p, JPEG, 'image/jpeg');
    await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'image', p_path: p, p_mime: 'image/jpeg', p_bytes: JPEG.length, p_duration_ms: null });
  }
  let e2 = null;
  const p4 = `${a.id}/${req.id}/${stamp}-3.jpg`;
  await a.client.uploadObject('request-media', p4, JPEG, 'image/jpeg');
  try { await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'image', p_path: p4, p_mime: 'image/jpeg', p_bytes: JPEG.length, p_duration_ms: null }); } catch (e) { e2 = e; }
  check('صورة رابعة مرفوضة', errCode(e2) === 'TOO_MANY', errCode(e2));

  let e3 = null;
  const pv2 = `${a.id}/${req.id}/${stamp}-v2.webm`;
  await a.client.uploadObject('request-media', pv2, VOICE, 'audio/webm');
  try { await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'voice', p_path: pv2, p_mime: 'audio/webm', p_bytes: VOICE.length, p_duration_ms: 5000 }); } catch (e) { e3 = e; }
  check('فويس تاني مرفوض', errCode(e3) === 'TOO_MANY', errCode(e3));

  let e4 = null;
  try { await a.client.rpc('cafe_add_media', { p_request_id: req.id, p_kind: 'image', p_path: `${b.id}/${req.id}/x.jpg`, p_mime: 'image/jpeg', p_bytes: 10, p_duration_ms: null }); } catch (e) { e4 = e; }
  check('مسار في مجلد عضو تاني مرفوض', errCode(e4) === 'BAD_PATH', errCode(e4));

  // 7) عضو غير طرف ما يقدرش يرفع في مجلد غيره (سياسة التخزين)
  let e5 = null;
  try { await b.client.uploadObject('request-media', `${a.id}/${req.id}/hack.jpg`, JPEG, 'image/jpeg'); } catch (e) { e5 = e; }
  check('عضو ما يقدرش يرفع في مجلد غيره', !!e5, errCode(e5));

  const fails = out.filter(r => !r.ok).length;
  console.log(`\n${out.length - fails}/${out.length} نجحت`);
  process.exit(fails ? 1 : 0);
} catch (e) {
  console.log('FAIL — توقف الاختبار:', e && (e.code || e.message));
  process.exit(2);
}
