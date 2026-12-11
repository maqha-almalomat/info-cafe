// اختبار حقيقي للرتب والأرقام على الخادم نفسه.
// التشغيل: node scripts/live-test-ranks.mjs
// ينشئ حسابين تجريبيين — احذفهما بعدها بـ supabase/cleanup-ranks-test.sql
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const stamp = Date.now().toString(36);
const DOMAIN = process.env.LIVE_EMAIL_DOMAIN || 'info-cafe-test.invalid';
const check = (label, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`);
const newClient = () => new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: mem() });
const codeOf = e => (e && e.code) || 'NO_CODE';

async function account({ name, alias, invite, tag }) {
  const client = newClient();
  const email = `${tag}.${stamp}@${DOMAIN}`;
  const res = await client.signUp(email, 'TestPass123!');
  if (!res.session) throw new Error('لا توجد جلسة من التسجيل: تأكيد البريد مفعّل؟');
  await client.rpc('cafe_register', { p_name: name, p_invite: invite, p_pseudonym: alias });
  const v = await client.rpc('cafe_view');
  return { client, email, id: v.me.id, v };
}

try {
  const chair = await account({ name: `رتب رئيس ${stamp}`, alias: `رتب ر ${stamp}`, invite: 'RANKTEST7', tag: 'rk-chair' });
  const want = [[0, 'عضو جديد'], [49, 'عضو جديد'], [50, 'عضو'], [299, 'عضو'], [300, 'من أهل المكان']];
  for (const [n, label] of want) {
    const got = await chair.client.rpc('cafe_rank', { p_earned: n });
    check(`الرتبة عند ${n} = ${label}`, got === label, `جاء ${got}`);
  }
  check('العضو الجديد بيبدأ من صفر نقطة', chair.v.points === 0, `جاء ${chair.v.points}`);
  const st = await chair.client.rpc('cafe_my_stats');
  check('إحصاء العضو: كسبان صفر', st.earned === 0, JSON.stringify(st));
  check('رتبة العضو الجديد «عضو جديد»', st.rank === 'عضو جديد', `جاء ${st.rank}`);
  check('الرتبة الجاية «عضو» عند 50', st.nextAt === 50 && st.nextRank === 'عضو', JSON.stringify(st));

  const inv = await chair.client.rpc('cafe_create_invite');
  const m = await account({ name: `رتب عضو ${stamp}`, alias: `رتب ع ${stamp}`, invite: inv, tag: 'rk-mem' });
  check('عضو جديد تاني كمان من صفر', m.v.points === 0, `جاء ${m.v.points}`);

  try { await m.client.rpc('cafe_post_request', { p_text: 'طلب وانا لسه من صفر', p_price: 5 }); check('الطلب من صفر مرفوض', false, 'اتنشر!'); }
  catch (e) { check('الطلب من صفر مرفوض (NO_POINTS)', codeOf(e) === 'NO_POINTS', codeOf(e)); }

  try { await chair.client.rpc('cafe_post_request', { p_text: 'طلب بسعر قديم', p_price: 4 }); check('سعر 4 مرفوض', false, 'اتنشر!'); }
  catch (e) { check('سعر 4 مرفوض (BAD_PRICE)', codeOf(e) === 'BAD_PRICE', codeOf(e)); }
} catch (e) {
  console.log('FAIL — الاستثناء:', e && e.message, e && e.code);
}
