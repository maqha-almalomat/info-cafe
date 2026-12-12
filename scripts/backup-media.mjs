// نسخة احتياطية من مرفقات المقهى (الصور والفويس) على جهازك.
// بيشتغل بحساب رئيس المجلس: بيقرأ كل المرفقات اللي ليه حق يشوفها وينزّلها ملفات.
//
// التشغيل:
//   INFO_CAFE_CHAIR_EMAIL=... INFO_CAFE_CHAIR_PASSWORD=... node scripts/backup-media.mjs [مجلد]
//
// المخرجات: مجلد فيه يوم/طلب/ملف + manifest.json بالمسارات والأحجام.
// حدود لازم تعرفها: مش بيتنفذ تلقائي (محتاج جهازك)، ومش بياخد ملفات اتحذفت من الداتابيز.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const email = process.env.INFO_CAFE_CHAIR_EMAIL;
const password = process.env.INFO_CAFE_CHAIR_PASSWORD;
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
const sess = JSON.parse(store.get('info_cafe_session_v1'));

const res = await fetch(`${SUPABASE_URL}/rest/v1/requests?select=id`, {
  headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${sess.access_token}` },
});
if (!res.ok) throw new Error('تعذّر قراءة الطلبات: ' + res.status);
const requests = await res.json();

const manifest = [];
let downloaded = 0, skipped = 0, failed = 0;
for (const r of requests) {
  let media = [];
  try { media = await c.rpc('cafe_request_media', { p_request_id: r.id }); } catch { continue; }
  for (const m of media || []) {
    const dir = path.join(root, r.id);
    fs.mkdirSync(dir, { recursive: true });
    const ext = m.kind === 'voice' ? (m.mime && m.mime.includes('mp4') ? 'm4a' : 'webm') : 'jpg';
    const file = path.join(dir, `${m.kind}-${m.id}.${ext}`);
    const entry = { request: r.id, media: m.id, kind: m.kind, path: m.path, bytes: m.bytes, file: path.relative(root, file) };
    if (fs.existsSync(file)) { skipped++; manifest.push({ ...entry, status: 'exists' }); continue; }
    try {
      const signRes = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/request-media/${encodeURIComponent(m.path).replace(/%2F/g, '/')}`, {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${sess.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: 120 }),
      });
      if (!signRes.ok) throw new Error('sign ' + signRes.status);
      const { signedURL } = await signRes.json();
      const dl = await fetch(`${SUPABASE_URL}/storage/v1${signedURL}`);
      if (!dl.ok) throw new Error('download ' + dl.status);
      const buf = Buffer.from(await dl.arrayBuffer());
      fs.writeFileSync(file, buf);
      entry.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      entry.status = 'saved';
      downloaded++;
    } catch (e) {
      entry.status = 'failed';
      entry.error = String(e.message || e);
      failed++;
    }
    manifest.push(entry);
  }
}

fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ takenAt: new Date().toISOString(), root, files: manifest }, null, 2));
console.log(JSON.stringify({ root, requests: requests.length, saved: downloaded, exists: skipped, failed, files: manifest.length }));
