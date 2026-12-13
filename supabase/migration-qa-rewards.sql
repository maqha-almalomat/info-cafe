-- ============================================================
-- مقهى المعلومات — الأسئلة والجوائز (ست مهام نقاط)
--
-- قرارات أحمد (٢٠٢٦-١٢-١٣):
-- 1) أول إجابة على سؤال جديد — نقاط مضاعفة.
-- 2) إجابة مقبولة — صاحب السؤال يختارها، ونقاطها كبيرة.
-- 3) سؤال وصل ٣ إجابات — السائل نفسه ياخد نقاط.
-- 4) تصحيح معلومة بمصدر — أعلى نقاط في الموقع.
-- 5) دعوة ناجحة — اللي دعا ياخد نقاط لما المدعو يجاوب أول إجابة.
-- 6) تحدي الأسبوع — سؤال واحد أسبوعي بأعلى نقاط، والفايز اسمه على الصفحة الرئيسية.
-- وقاعدتين:
--   • مفيش نقاط لإجابة أقل من ٢٠ كلمة.
--   • مفيش نقاط لو نفس الشخص جاوب مرتين على نفس السؤال.
--
-- كل النقاط بتتحسب في الداتابيز (مش في المتصفح) عشان ما تتلاعبش،
-- وكل الأرقام في cafe_config مش في الكود.
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

-- ===== الأرقام =====
alter table public.cafe_config add column if not exists q_min_words int not null default 20;
alter table public.cafe_config add column if not exists q_answer_points int not null default 5;
alter table public.cafe_config add column if not exists q_first_multiplier int not null default 2;
alter table public.cafe_config add column if not exists q_accepted_points int not null default 15;
alter table public.cafe_config add column if not exists q_three_answers_points int not null default 5;
alter table public.cafe_config add column if not exists q_correction_points int not null default 30;
alter table public.cafe_config add column if not exists q_weekly_points int not null default 50;
alter table public.cafe_config add column if not exists q_invite_points int not null default 10;

-- أسباب جديدة في الدفتر (كلها داخلة في «النقاط المكتسبة» زي payout)
alter table public.ledger drop constraint if exists ledger_reason_check;
alter table public.ledger add constraint ledger_reason_check
  check (reason in ('grant','hold','refund','payout','fee','penalty',
                    'answer','accepted','correction','weekly','three_answers','invite'));

-- ===== مين دعا مين =====
alter table public.profiles add column if not exists invited_by uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists invite_rewarded boolean not null default false;
update public.profiles p set invited_by = i.created_by
  from public.invites i
 where i.used_by = p.id and p.invited_by is null and i.created_by is not null and i.created_by <> p.id;

-- ===== الجداول =====
create table if not exists public.q_questions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  text text not null,
  is_weekly boolean not null default false,
  week text,
  answers_count int not null default 0,
  rewarded_three boolean not null default false,
  accepted_answer_id uuid,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint q_question_len check (char_length(text) between 10 and 400)
);
create index if not exists q_questions_created_idx on public.q_questions (created_at desc);
create unique index if not exists q_one_weekly_open on public.q_questions (is_weekly) where (is_weekly and accepted_answer_id is null);

create table if not exists public.q_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.q_questions(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  source_url text,
  is_correction boolean not null default false,
  created_at timestamptz not null default now(),
  -- قاعدة أحمد: مفيش إجابة تانية من نفس الشخص على نفس السؤال
  constraint q_answer_once unique (question_id, author_id),
  constraint q_answer_len check (char_length(body) between 20 and 2000)
);
create index if not exists q_answers_question_idx on public.q_answers (question_id, created_at);

alter table public.q_questions enable row level security;
alter table public.q_answers enable row level security;
revoke all on public.q_questions, public.q_answers from public, anon, authenticated;

-- ===== مساعدات =====
create or replace function public.cafe_words(p_text text) returns int
language sql immutable as $$
  select coalesce(array_length(regexp_split_to_array(btrim(coalesce(p_text, '')), '\s+'), 1), 0)
$$;

-- مكافأة داخلية: من الحساب العام للعضو (سبب payout، بتتحسب في الرتبة)
create or replace function public.cafe_reward(p_to uuid, p_amount int, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_amount is null or p_amount <= 0 then return; end if;
  insert into public.ledger (request_id, from_account, to_account, amount, reason, at)
  values (null, 'mint', p_to::text, p_amount, 'payout', now());
end $$;
revoke all on function public.cafe_reward(uuid, int, text) from public, anon, authenticated;

-- ===== ١) اسأل =====
create or replace function public.cafe_qa_ask(p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_text text := btrim(coalesce(p_text, '')); v_id uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل.');
  end if;
  if char_length(v_text) < 10 then perform public.cafe_fail('BAD_TEXT', 'اكتب السؤال في سطر واضح.'); end if;
  insert into public.q_questions (author_id, text) values (v_uid, v_text) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.cafe_qa_ask(text) from public, anon;
grant execute on function public.cafe_qa_ask(text) to authenticated;

-- ===== ٢) جاوب (+ قواعد النقاط) =====
create or replace function public.cafe_qa_answer(p_question uuid, p_body text, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_src text := nullif(btrim(coalesce(p_source, '')), '');
  v_q public.q_questions;
  v_cfg public.cafe_config;
  v_words int;
  v_is_first boolean;
  v_awarded int := 0;
  v_id uuid;
  v_inviter uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_q from public.q_questions where id = p_question for update;
  if v_q.id is null then perform public.cafe_fail('NOT_FOUND', 'السؤال مش موجود.'); end if;
  if v_q.author_id = v_uid then
    perform public.cafe_fail('OWN_QUESTION', 'ما ينفعش تجاوب على سؤالك — مفيش نقاط لده.');
  end if;
  if exists (select 1 from public.q_answers a where a.question_id = p_question and a.author_id = v_uid) then
    perform public.cafe_fail('ALREADY_ANSWERED', 'جاوبت على السؤال ده قبل كده — إجابة واحدة بس لكل عضو.');
  end if;
  v_words := public.cafe_words(v_body);
  if v_words < coalesce(v_cfg.q_min_words, 20) then
    perform public.cafe_fail('TOO_SHORT',
      'الإجابة لازم تكون ' || coalesce(v_cfg.q_min_words, 20) || ' كلمة على الأقل عشان تاخد نقاط. كتبت ' || v_words || '.');
  end if;

  v_is_first := (v_q.answers_count = 0);

  insert into public.q_answers (question_id, author_id, body, source_url, is_correction)
  values (p_question, v_uid, v_body, v_src, v_src is not null)
  returning id into v_id;

  update public.q_questions
     set answers_count = answers_count + 1
   where id = p_question;

  -- (١) نقاط الإجابة: مضاعفة لو أول إجابة على السؤال
  v_awarded := coalesce(v_cfg.q_answer_points, 5);
  if v_is_first then
    v_awarded := v_awarded * greatest(coalesce(v_cfg.q_first_multiplier, 2), 1);
  end if;
  perform public.cafe_reward(v_uid, v_awarded, 'answer');

  -- (٣) السؤال وصل ٣ إجابات → نقاط للسائل (مرة واحدة)
  if (v_q.answers_count + 1) >= 3 and not v_q.rewarded_three then
    perform public.cafe_reward(v_q.author_id, coalesce(v_cfg.q_three_answers_points, 5), 'three_answers');
    update public.q_questions set rewarded_three = true where id = p_question;
  end if;

  -- (٥) دعوة ناجحة: أول إجابة للمدعو → نقاط للي دعاه (مرة واحدة)
  select p.invited_by into v_inviter from public.profiles p where p.id = v_uid and p.invite_rewarded = false;
  if v_inviter is not null then
    perform public.cafe_reward(v_inviter, coalesce(v_cfg.q_invite_points, 10), 'invite');
    update public.profiles set invite_rewarded = true where id = v_uid;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'points', v_awarded, 'first', v_is_first);
end $$;
revoke all on function public.cafe_qa_answer(uuid, text, text) from public, anon;
grant execute on function public.cafe_qa_answer(uuid, text, text) to authenticated;

-- ===== ٣) صاحب السؤال يختار الإجابة المقبولة =====
create or replace function public.cafe_qa_accept(p_answer uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_a public.q_answers;
  v_q public.q_questions;
  v_cfg public.cafe_config;
  v_pts int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_a from public.q_answers where id = p_answer;
  if v_a.id is null then perform public.cafe_fail('NOT_FOUND', 'الإجابة مش موجودة.'); end if;
  select * into v_q from public.q_questions where id = v_a.question_id for update;
  if v_q.author_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'صاحب السؤال بس هو اللي يختار.'); end if;
  if v_q.accepted_answer_id is not null then perform public.cafe_fail('ALREADY_ACCEPTED', 'السؤال ده اتختار له إجابة خلاص.'); end if;

  update public.q_questions
     set accepted_answer_id = p_answer, accepted_at = now()
   where id = v_q.id;

  -- (٤) تصحيح بمصدر = أعلى نقاط، وإلا نقاط الإجابة المقبولة
  v_pts := case when v_a.is_correction then coalesce(v_cfg.q_correction_points, 30)
                else coalesce(v_cfg.q_accepted_points, 15) end;
  perform public.cafe_reward(v_a.author_id, v_pts, case when v_a.is_correction then 'correction' else 'accepted' end);
  return jsonb_build_object('ok', true, 'points', v_pts);
end $$;
revoke all on function public.cafe_qa_accept(uuid) from public, anon;
grant execute on function public.cafe_qa_accept(uuid) to authenticated;

-- ===== ٤) تحدي الأسبوع: رئيس المجلس يفتحه ويختار الفايز =====
create or replace function public.cafe_qa_weekly_open(p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_text text := btrim(coalesce(p_text,'')); v_id uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  if char_length(v_text) < 10 then perform public.cafe_fail('BAD_TEXT', 'اكتب سؤال التحدي.'); end if;
  if exists (select 1 from public.q_questions q where q.is_weekly and q.accepted_answer_id is null) then
    perform public.cafe_fail('WEEKLY_OPEN', 'فيه تحدي أسبوع مفتوح بالفعل — اقفل الأول.');
  end if;
  insert into public.q_questions (author_id, text, is_weekly, week)
  values (v_uid, v_text, true, to_char(now(), 'IYYY-"W"IW')) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.cafe_qa_weekly_open(text) from public, anon;
grant execute on function public.cafe_qa_weekly_open(text) to authenticated;

create or replace function public.cafe_qa_weekly_pick(p_answer uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_a public.q_answers; v_q public.q_questions; v_cfg public.cafe_config; v_pts int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_a from public.q_answers where id = p_answer;
  if v_a.id is null then perform public.cafe_fail('NOT_FOUND', 'الإجابة مش موجودة.'); end if;
  select * into v_q from public.q_questions where id = v_a.question_id for update;
  if not v_q.is_weekly then perform public.cafe_fail('NOT_WEEKLY', 'الإجابة دي مش على تحدي الأسبوع.'); end if;
  if v_q.accepted_answer_id is not null then perform public.cafe_fail('ALREADY_ACCEPTED', 'التحدي ده اتقفل خلاص.'); end if;
  v_pts := coalesce(v_cfg.q_weekly_points, 50);
  update public.q_questions set accepted_answer_id = p_answer, accepted_at = now() where id = v_q.id;
  perform public.cafe_reward(v_a.author_id, v_pts, 'weekly');
  return jsonb_build_object('ok', true, 'points', v_pts);
end $$;
revoke all on function public.cafe_qa_weekly_pick(uuid) from public, anon;
grant execute on function public.cafe_qa_weekly_pick(uuid) to authenticated;

-- ===== ٥) القراءة =====
create or replace function public.cafe_qa_list(p_limit int default 30)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(jsonb_agg(q order by (q->>'createdAt')::bigint desc), '[]'::jsonb) into v_out from (
    select jsonb_build_object(
      'id', x.id, 'text', x.text, 'author', public.cafe_pseudonym(x.author_id),
      'mine', x.author_id = v_uid, 'weekly', x.is_weekly,
      'answersCount', x.answers_count, 'acceptedAnswerId', x.accepted_answer_id,
      'createdAt', public.cafe_ms(x.created_at),
      'answers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', a.id, 'body', a.body, 'author', public.cafe_pseudonym(a.author_id),
          'mine', a.author_id = v_uid, 'source', a.source_url,
          'correction', a.is_correction, 'accepted', a.id = x.accepted_answer_id,
          'words', public.cafe_words(a.body), 'at', public.cafe_ms(a.created_at)
        ) order by a.created_at)
        from public.q_answers a where a.question_id = x.id), '[]'::jsonb)
    ) as q
    from (select * from public.q_questions order by created_at desc limit greatest(coalesce(p_limit, 30), 1)) x
  ) s;
  return v_out;
end $$;
revoke all on function public.cafe_qa_list(int) from public, anon;
grant execute on function public.cafe_qa_list(int) to authenticated;

-- للصفحة الرئيسية: تحدي الأسبوع الحالي + آخر فايز
create or replace function public.cafe_qa_weekly()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_open jsonb; v_last jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select jsonb_build_object('id', q.id, 'text', q.text, 'answersCount', q.answers_count,
                            'points', (select q_weekly_points from public.cafe_config))
    into v_open from public.q_questions q
   where q.is_weekly and q.accepted_answer_id is null
   order by q.created_at desc limit 1;
  select jsonb_build_object('question', q.text, 'winner', public.cafe_pseudonym(a.author_id),
                            'at', public.cafe_ms(q.accepted_at))
    into v_last
    from public.q_questions q join public.q_answers a on a.id = q.accepted_answer_id
   where q.is_weekly and q.accepted_answer_id is not null
   order by q.accepted_at desc limit 1;
  return jsonb_build_object('open', v_open, 'last', v_last);
end $$;
revoke all on function public.cafe_qa_weekly() from public, anon;
grant execute on function public.cafe_qa_weekly() to authenticated;

-- ===== ٦) الدعوة بتتسجل مع التسجيل =====
create or replace function public.cafe_register(p_name text, p_invite text, p_pseudonym text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_alias text := btrim(coalesce(p_pseudonym, ''));
  v_inv public.invites;
  v_cfg public.cafe_config;
  v_at timestamptz := public.cafe_now();
  v_p public.profiles;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_p from public.profiles where id = v_uid;
  if found then
    return jsonb_build_object('id', v_p.id, 'name', v_p.name,
                              'pseudonym', coalesce(v_p.pseudonym, v_p.name), 'role', v_p.role);
  end if;
  select * into v_cfg from public.cafe_config;
  if char_length(v_name) < 2 or char_length(v_name) > 30 then
    perform public.cafe_fail('BAD_NAME', 'الاسم من 2 إلى 30 حرفًا.');
  end if;
  if v_alias = '' then v_alias := v_name; end if;
  if char_length(v_alias) < 2 or char_length(v_alias) > 20 then
    perform public.cafe_fail('BAD_ALIAS', 'الاسم المستعار من 2 إلى 20 حرفًا.');
  end if;
  if exists (select 1 from public.profiles p where lower(coalesce(p.pseudonym, p.name)) = lower(v_alias)) then
    perform public.cafe_fail('ALIAS_TAKEN', 'الاسم المستعار مستخدم، جرّب غيره.');
  end if;
  if exists (select 1 from public.profiles p where lower(p.name) = lower(v_name)) then
    perform public.cafe_fail('NAME_TAKEN', 'الاسم مستخدم.');
  end if;
  select * into v_inv from public.invites
   where code = upper(btrim(coalesce(p_invite, ''))) for update;
  if not found then perform public.cafe_fail('BAD_INVITE', 'رابط الدعوة غير صالح.'); end if;
  if v_inv.used_by is not null then perform public.cafe_fail('INVITE_USED', 'رابط الدعوة استُخدم من قبل.'); end if;

  insert into public.profiles (id, name, pseudonym, role, created_at, invited_by)
  values (v_uid, v_name, v_alias, v_inv.role, v_at,
          case when v_inv.created_by is distinct from v_uid then v_inv.created_by else null end)
  returning * into v_p;

  update public.invites set used_by = v_uid where code = v_inv.code;
  if coalesce(v_cfg.initial_points, 0) > 0 then
    perform public.cafe_transfer('mint', v_uid::text, v_cfg.initial_points, 'grant', null, v_at);
  end if;
  return jsonb_build_object('id', v_p.id, 'name', v_p.name,
                            'pseudonym', v_p.pseudonym, 'role', v_p.role);
end $$;

select (select count(*) from public.q_questions) as questions,
       (select q_answer_points || '/' || q_accepted_points || '/' || q_correction_points || '/' || q_weekly_points
          from public.cafe_config) as points;
