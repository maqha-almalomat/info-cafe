// استرجاع مرفقات المقهى من نسخة احتياطية على جهازك.
// بيرفع الملفات الناقصة من مجلد النسخة وبيتحقق من كل ملف بعد الرفع:
//   - ينزّله تاني ويقارن sha256 باللي في الـmanifest
//   - يتأكد إن صف المرفق في الداتابيز لسه بيشاور على نفس المسار
//
// التشغيل:
//   INFO_CAFE_USER_EMAIL=... INFO_CAFE_USER_PASSWORD=... node scripts/restore-media.mjs backup-media/2026-12-12
//   أو بمفتاح الخدمة (يقدر يرفع في مجلد أي عضو):
//   INFO_CAFE_SERVICE_KEY=... node scripts/restore-media.mjs backup-media/2026-12-12
//
// ملاحظة مهمة: سياسة الرفع بتمنع أي حد يرفع في مجلد عضو تاني، فالاسترجاع بمجلد عضو
// محتاج جلسة صاحب الملف نفسه، أو مفتاح service_role (من لوحة Supabase، وميتحطش في الكود).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const dir = process.argv[2];
if (!dir) { console.error('حدد مجلد النسخة: node scripts/restore-media.mjs backup-media/2026-12-12'); process.exit(2); }
const manifestPath = path.join(path.resolve(dir), 'manifest.json');
if (!fs.existsSync(manifestPath)) { console.error('مفيش manifest.json في المجلد ده.'); process.exit(2); }
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const svc = process.env.INFO_CAFE_SERVICE_KEY || '';
const email = process.env.INFO_CAFE_USER_EMAIL || '';
const password = process.env.INFO_CAFE_USER_PASSWORD || '';
if (!svc && (!email || !password)) {
  console.error('لازم INFO_CAFE_SERVICE_KEY أو INFO_CAFE_USER_EMAIL + INFO_CAFE_USER_PASSWORD.');
  process.exit(2);
}

const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const store = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(store) });

let token = svc;
if (!svc) {
  await c.signInWithPassword(email, password);
  token = JSON.parse(store.get('info_cafe_session_v1')).access_token;
}

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const objUrl = p => `${SUPABASE_URL}/storage/v1/object/request-media/${p.split('/').map(encodeURIComponent).join('/')}`;

async function download(p) {
  const sign = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/request-media/${p.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 120 }),
  });
  if (!sign.ok) return null;
  const { signedURL } = await sign.json();
  const dl = await fetch(`${SUPABASE_URL}/storage/v1${signedURL}`);
  if (!dl.ok) return null;
  return Buffer.from(await dl.arrayBuffer());
}

const report = { restored: [], alreadyOk: [], failed: [], rowsMissing: [] };
for (const raw of manifest.files || []) {
  // بندعم شكل الـmanifest الجديد والقديم
  const e = { ...raw, path: raw.storage_path || raw.path, request: raw.request_id || raw.request };
  const file = path.join(path.resolve(dir), e.file);
  if (!fs.existsSync(file)) { report.failed.push({ path: e.path, why: 'الملف مش موجود في النسخة' }); continue; }
  const buf = fs.readFileSync(file);
  const want = e.sha256 || sha(buf);

  const have = await download(e.path);
  if (have && sha(have) === want) { report.alreadyOk.push(e.path); }
  else {
    const up = await fetch(objUrl(e.path), {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': e.mime || 'application/octet-stream', 'x-upsert': 'true' },
      body: buf,
    });
    if (!up.ok && up.status !== 409) {
      let msg = ''; try { msg = (await up.json()).message || ''; } catch { /* تجاهل */ }
      report.failed.push({ path: e.path, why: `رفع ${up.status} ${msg}`.trim() });
      continue;
    }
    const again = await download(e.path);
    if (!again) { report.failed.push({ path: e.path, why: 'الرفع تم بس التنزيل فشل' }); continue; }
    if (sha(again) !== want) { report.failed.push({ path: e.path, why: 'البصمة مش مطابقة بعد الرفع' }); continue; }
    report.restored.push(e.path);
  }

  // الصف في الداتابيز لسه بيشاور على الملف؟
  try {
    const rows = await c.rpc('cafe_request_media', { p_request_id: e.request });
    const found = (rows || []).some(m => m.path === e.path);
    if (!found) report.rowsMissing.push({ path: e.path, request: e.request });
  } catch (err) {
    report.rowsMissing.push({ path: e.path, request: e.request, why: String(err.message || err) });
  }
}

console.log(JSON.stringify({
  dir: path.resolve(dir),
  total: (manifest.files || []).length,
  restored: report.restored.length,
  alreadyOk: report.alreadyOk.length,
  failed: report.failed.length,
  rowsMissing: report.rowsMissing.length,
  details: report,
}, null, 2));
process.exit(report.failed.length || report.rowsMissing.length ? 1 : 0);
