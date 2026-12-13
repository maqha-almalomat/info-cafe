// فحص أمني حي: ماذا يقدر يعمل الزائر (anon key) والعضو العادي ضد الـ REST والـ RPC مباشرة.
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const H = (k, t) => ({ apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${t || k}`, 'Content-Type': 'application/json' });
async function call(method, path, token, body) {
  const r = await fetch(`${SUPABASE_URL}${path}`, { method, headers: H(token), body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text.slice(0, 160).replace(/\s+/g, ' ') };
}
const show = (label, r) => console.log(`${label} → ${r.status} ${r.body}`);

console.log('===== كزائر (anon key بس، من غير تسجيل دخول)');
show('GET profiles', await call('GET', '/rest/v1/profiles?select=id,name&limit=3', SUPABASE_ANON_KEY));
show('GET q_questions', await call('GET', '/rest/v1/q_questions?select=*&limit=3', SUPABASE_ANON_KEY));
show('GET ledger', await call('GET', '/rest/v1/ledger?select=*&limit=3', SUPABASE_ANON_KEY));
show('GET invites', await call('GET', '/rest/v1/invites?select=code&limit=3', SUPABASE_ANON_KEY));
show('POST q_questions', await call('POST', '/rest/v1/q_questions', SUPABASE_ANON_KEY, { text: 'محاولة كتابة مباشرة من زائر', author_id: null }));
show('RPC cafe_qa_ask', await call('POST', '/rest/v1/rpc/cafe_qa_ask', SUPABASE_ANON_KEY, { p_text: 'سؤال من زائر مش مسجل' }));
show('RPC cafe_create_invite', await call('POST', '/rest/v1/rpc/cafe_create_invite', SUPABASE_ANON_KEY, {}));
show('RPC cafe_transfer', await call('POST', '/rest/v1/rpc/cafe_transfer', SUPABASE_ANON_KEY, { p_from: 'mint', p_to: 'x', p_amount: 100, p_reason: 'payout' }));
show('RPC cafe_reward', await call('POST', '/rest/v1/rpc/cafe_reward', SUPABASE_ANON_KEY, { p_to: 'x', p_amount: 100, p_reason: 'payout' }));
show('RPC cafe_public_stats', await call('POST', '/rest/v1/rpc/cafe_public_stats', SUPABASE_ANON_KEY, {}));

console.log('===== كعضو عادي');
const mem = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) } });
const stamp = Date.now().toString(36);
await c.signInWithPassword('sec.mxlv6c2y@info-cafe-test.invalid', 'TestPass123!');
console.log('MEMBER_SESSION ok');
const tok = JSON.parse(mem.get('info_cafe_session_v1')).access_token;
show('GET profiles', await call('GET', '/rest/v1/profiles?select=id,name,pseudonym,role&limit=5', tok));
show('GET ledger', await call('GET', '/rest/v1/ledger?select=*&limit=5', tok));
show('GET invites', await call('GET', '/rest/v1/invites?select=code,created_by&limit=5', tok));
show('GET q_answers', await call('GET', '/rest/v1/q_answers?select=*&limit=3', tok));
show('POST q_questions', await call('POST', '/rest/v1/q_questions', tok, { text: 'كتابة مباشرة من عضو', author_id: null }));
show('PATCH profiles (role)', await call('PATCH', '/rest/v1/profiles?id=eq.' + JSON.parse(mem.get('info_cafe_session_v1')).user.id, tok, { role: 'chair' }));
show('RPC cafe_transfer', await call('POST', '/rest/v1/rpc/cafe_transfer', tok, { p_from: 'mint', p_to: JSON.parse(mem.get('info_cafe_session_v1')).user.id, p_amount: 500, p_reason: 'payout' }));
show('RPC cafe_reward', await call('POST', '/rest/v1/rpc/cafe_reward', tok, { p_to: JSON.parse(mem.get('info_cafe_session_v1')).user.id, p_amount: 500, p_reason: 'payout' }));
show('RPC cafe_daily_set', await call('POST', '/rest/v1/rpc/cafe_daily_set', tok, { p_text: 'مهمة من عضو', p_points: 15 }));
show('RPC cafe_bet_create', await call('POST', '/rest/v1/rpc/cafe_bet_create', tok, { p_question: 'رهان من عضو', p_kind: 'yesno' }));
show('RPC cafe_member_delete', await call('POST', '/rest/v1/rpc/cafe_member_delete', tok, { p_id: JSON.parse(mem.get('info_cafe_session_v1')).user.id }));
show('RPC cafe_admin_audit', await call('POST', '/rest/v1/rpc/cafe_admin_audit', tok, {}));
console.log('EMAIL', `sec.${stamp}@info-cafe-test.invalid`);
