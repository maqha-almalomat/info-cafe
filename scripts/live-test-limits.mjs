// فحص حي لحدود الأسئلة والإجابات وقيد رابط المصدر.
import { SupabaseClient } from '../src/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const mem = new Map();
const c = new SupabaseClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, storage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) } });
const stamp = Date.now().toString(36);
const r = await c.signUp(`lim.${stamp}@info-cafe-test.invalid`, 'TestPass123!');
if (!r.session) throw new Error('no session');
await c.rpc('cafe_register', { p_name: `حدود تجربة ${stamp}`, p_invite: 'PROBE50', p_pseudonym: `حدود ${stamp}`.slice(0, 18) });
console.log('EMAIL', `lim.${stamp}@info-cafe-test.invalid`);
const check = (label, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}${extra ? ' — ' + extra : ''}`);
const err = e => `${e.code || 'NO_CODE'}: ${e.message || ''}`;

const q1 = await c.rpc('cafe_qa_ask', { p_text: 'سؤال حدود أول: ليه السما لونها أزرق في النهار؟' });
check('السؤال الأول عدى', !!q1.id);
try {
  await c.rpc('cafe_qa_ask', { p_text: 'سؤال حدود تاني على طول: ليه البحر مالح؟' });
  check('السؤال التاني فورًا اترفض', false, 'عدّى!');
} catch (e) { check('السؤال التاني فورًا اترفض (ASK_TOO_SOON)', (e.code === 'ASK_TOO_SOON'), err(e)); }

const list = await c.rpc('cafe_qa_list', { p_limit: 30 });
const houses = list.filter(x => !x.acceptedAnswerId && !x.mine && !(x.answers || []).length);
const body = Array.from({ length: 25 }, (_, i) => 'كلمة' + (i + 1)).join(' ');
const a1 = await c.rpc('cafe_qa_answer', { p_question: houses[0].id, p_body: body });
check('أول إجابة عدت', a1.points > 0, JSON.stringify(a1));
try {
  await c.rpc('cafe_qa_answer', { p_question: houses[1].id, p_body: body });
  check('تاني إجابة فورًا اترفضت', false, 'عدّت!');
} catch (e) { check('تاني إجابة فورًا اترفضت (ANSWER_TOO_SOON)', e.code === 'ANSWER_TOO_SOON', err(e)); }
try {
  await c.rpc('cafe_qa_answer', { p_question: houses[2].id, p_body: body, p_source: 'javascript:alert(1)' });
  check('مصدر javascript: اترفض', false, 'عدّى!');
} catch (e) { check('مصدر javascript: اترفض (BAD_SOURCE)', e.code === 'BAD_SOURCE', err(e)); }
console.log('DONE');
