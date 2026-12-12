// نسخة احتياطية من مرفقات المقهى (الصور والفويس) على جهازك.
// بيشتغل بحساب رئيس المجلس: بيسحب كل المرفقات اللي ليه حق يشوفها وينزّلها ملفات،
// ومعاها manifest.json بيربط كل ملف بصفه في الداتابيز (request_media).
//
// التشغيل:
//   INFO_CAFE_CHAIR_EMAIL=... INFO_CAFE_CHAIR_PASSWORD=... node scripts/backup-media.mjs [مجلد]
//
// المخرجات: backup-media/<التاريخ>/<رقم الطلب>/<نوع>-<رقم الصف>.<امتداد> + manifest.json
//   manifest فيه: رقم الصف، رقم الطلب، صاحب الملف، المسار في المخزن، الحجم، sha256، وحالة السحب.
// حدود: مش بيتنفذ تلقائي (محتاج جهازك)، ومش بياخد ملفات مالهاش صف في الداتابيز (الفحص اليومي بيبلّغ عنها).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const email = process.env.INFO_CAFE_CHAIR_EMAIL || process.env.INFO_CAFE_USER_EMAIL;
const password = process.env.INFO_CAFE_CHAIR_PASSWORD || process.env.INFO_CAFE_USER_PASSWORD;
if (!email || !password) {
  console.error('لازم تحدد INFO_CAFE_CHAIR_EMAIL و INFO_CAFE_CHAIR_PASSWORD.');
  process.exit(2);
}
const mem = m => ({ getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
const store = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem(store) });

const day = new Date().toISOString().slice(0, 10);
const root = path.resolve(process.argv[2] || `backup-media/${day}`);
fs.mkdirSync(root, { recursive: true });

await c.signInWithPassword(email, password);
const token = JSON.parse(store.get('info_cafe_session_v1')).access_token;
const index = await c.rpc('cafe_media_index');
if (!Array.isArray(index)) throw new Error('تعذّر قراءة فهرس المرفقات.');

const enc = p => p.split('/').map(encodeURIComponent).join('/');
const ext = m => (m.kind === 'voice'
  ? ((m.mime || '').includes('mp4') ? 'm4a' : (m.mime || '').includes('mpeg') ? 'mp3' : 'webm')
  : ((m.mime || '').includes('png') ? 'png' : (m.mime || '').includes('webp') ? 'webp' : 'jpg'));

const manifest = [];
let saved = 0, skipped = 0, failed = 0;
for (const m of index) {
  const dir = path.join(root, m.request_id);
  fs.mkdirSync(dir, { recursive: true });
  const rel = path.join(m.request_id, `${m.kind}-${m.media_id}.${ext(m)}`);
  const file = path.join(root, rel);
  const entry = {
    media_id: m.media_id, request_id: m.request_id, uploader_id: m.uploader_id,
    kind: m.kind, mime: m.mime, bytes: m.bytes, created_at: m.created_at,
    storage_path: m.path, file: rel,
  };
  if (!m.in_bucket) { entry.status = 'missing_in_bucket'; failed++; manifest.push(entry); continue; }
  if (fs.existsSync(file)) {
    const buf = fs.readFileSync(file);
    entry.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    entry.status = 'exists'; skipped++; manifest.push(entry); continue;
  }
  try {
    const sign = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/request-media/${enc(m.path)}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 120 }),
    });
    if (!sign.ok) throw new Error('sign ' + sign.status);
    const { signedURL } = await sign.json();
    const dl = await fetch(`${SUPABASE_URL}/storage/v1${signedURL}`);
    if (!dl.ok) throw new Error('download ' + dl.status);
    const buf = Buffer.from(await dl.arrayBuffer());
    fs.writeFileSync(file, buf);
    entry.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    entry.status = 'saved'; saved++;
  } catch (e) {
    entry.status = 'failed';
    entry.error = String(e.message || e);
    failed++;
  }
  manifest.push(entry);
}

fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
  takenAt: new Date().toISOString(), bucket: 'request-media', root,
  counts: { rows: index.length, saved, exists: skipped, failed },
  files: manifest,
}, null, 2));
console.log(JSON.stringify({ root, rows: index.length, saved, exists: skipped, failed }));
process.exit(failed ? 1 : 0);
