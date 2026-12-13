-- ============================================================
-- مقهى المعلومات — حدود الأسئلة والإجابات + قيد رابط المصدر
-- قرار أحمد (٢٠٢٦-١٢-١٣، بعد الفحص الأمني):
--   • سؤال كل ٦٠ ثانية، وسقف ٢٠ سؤال في اليوم للعضو.
--   • إجابة كل ٣٠ ثانية، وسقف ٥٠ إجابة في اليوم.
--   • source_url يقبل http/https بس (طبقة تانية جانب فلتر الواجهة).
-- الأرقام كلها في cafe_config وتتغير من غير نشر.
-- يُنفَّذ مرة واحدة. آمن للتكرار.
-- ============================================================

alter table public.cafe_config add column if not exists q_ask_gap_seconds int not null default 60;
alter table public.cafe_config add column if not exists q_ask_daily int not null default 20;
alter table public.cafe_config add column if not exists q_answer_gap_seconds int not null default 30;
alter table public.cafe_config add column if not exists q_answer_daily int not null default 50;

-- قيد رابط المصدر: http/https بس
alter table public.q_answers drop constraint if exists q_answer_source_url;
alter table public.q_answers add constraint q_answer_source_url
  check (source_url is null or source_url ~* '^https?://[^[:space:]]+$');
alter table public.q_questions drop constraint if exists q_question_source_url;
alter table public.q_questions add constraint q_question_source_url
  check (source_url is null or source_url ~* '^https?://[^[:space:]]+$');

-- ===== ١) اسأل: فاصل زمني + سقف يومي =====
create or replace function public.cafe_qa_ask(p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_id uuid;
  v_cfg public.cafe_config;
  v_last timestamptz;
  v_today int;
  v_wait int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل.');
  end if;
  if char_length(v_text) < 10 then perform public.cafe_fail('BAD_TEXT', 'اكتب السؤال في سطر واضح.'); end if;
  select * into v_cfg from public.cafe_config;

  select max(created_at) into v_last from public.q_questions where author_id = v_uid;
  if v_last is not null and now() - v_last < make_interval(secs => coalesce(v_cfg.q_ask_gap_seconds, 60)) then
    v_wait := ceil(extract(epoch from (make_interval(secs => coalesce(v_cfg.q_ask_gap_seconds, 60)) - (now() - v_last))));
    perform public.cafe_fail('ASK_TOO_SOON',
      'استنى شوية قبل ما تسأل تاني — فاضل ' || v_wait || ' ثانية.');
  end if;

  select count(*) into v_today from public.q_questions
   where author_id = v_uid and created_at >= date_trunc('day', public.cafe_now());
  if v_today >= coalesce(v_cfg.q_ask_daily, 20) then
    perform public.cafe_fail('ASK_DAILY_LIMIT',
      'وصلت حد ' || coalesce(v_cfg.q_ask_daily, 20) || ' سؤال في اليوم. جرّب بكرة.');
  end if;

  insert into public.q_questions (author_id, text) values (v_uid, v_text) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.cafe_qa_ask(text) from public, anon;
grant execute on function public.cafe_qa_ask(text) to authenticated;

-- ===== ٢) جاوب: فاصل زمني + سقف يومي (بعد قواعد النقاط) =====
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
  v_last timestamptz;
  v_today int;
  v_wait int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;

  if v_src is not null and v_src !~* '^https?://[^[:space:]]+$' then
    perform public.cafe_fail('BAD_SOURCE', 'رابط المصدر لازم يبدأ بـ http:// أو https://');
  end if;

  select max(created_at) into v_last from public.q_answers where author_id = v_uid;
  if v_last is not null and now() - v_last < make_interval(secs => coalesce(v_cfg.q_answer_gap_seconds, 30)) then
    v_wait := ceil(extract(epoch from (make_interval(secs => coalesce(v_cfg.q_answer_gap_seconds, 30)) - (now() - v_last))));
    perform public.cafe_fail('ANSWER_TOO_SOON',
      'استنى شوية قبل ما تجاوب تاني — فاضل ' || v_wait || ' ثانية.');
  end if;

  select count(*) into v_today from public.q_answers
   where author_id = v_uid and created_at >= date_trunc('day', public.cafe_now());
  if v_today >= coalesce(v_cfg.q_answer_daily, 50) then
    perform public.cafe_fail('ANSWER_DAILY_LIMIT',
      'وصلت حد ' || coalesce(v_cfg.q_answer_daily, 50) || ' إجابة في اليوم. جرّب بكرة.');
  end if;

  select * into v_q from public.q_questions where id = p_question for update;
  if v_q.id is null then perform public.cafe_fail('NOT_FOUND', 'السؤال مش موجود.'); end if;
  if v_q.author_id is not null and v_q.author_id = v_uid then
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

  update public.q_questions set answers_count = answers_count + 1 where id = p_question;

  v_awarded := coalesce(v_cfg.q_answer_points, 5);
  if v_is_first then v_awarded := v_awarded * greatest(coalesce(v_cfg.q_first_multiplier, 2), 1); end if;
  perform public.cafe_reward(v_uid, v_awarded, 'answer');

  if (v_q.answers_count + 1) >= 3 and not v_q.rewarded_three and v_q.author_id is not null then
    perform public.cafe_reward(v_q.author_id, coalesce(v_cfg.q_three_answers_points, 5), 'three_answers');
    update public.q_questions set rewarded_three = true where id = p_question;
  end if;

  select p.invited_by into v_inviter from public.profiles p where p.id = v_uid and p.invite_rewarded = false;
  if v_inviter is not null then
    perform public.cafe_reward(v_inviter, coalesce(v_cfg.q_invite_points, 10), 'invite');
    update public.profiles set invite_rewarded = true where id = v_uid;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'points', v_awarded, 'first', v_is_first);
end $$;
revoke all on function public.cafe_qa_answer(uuid, text, text) from public, anon;
grant execute on function public.cafe_qa_answer(uuid, text, text) to authenticated;

select q_ask_gap_seconds, q_ask_daily, q_answer_gap_seconds, q_answer_daily from public.cafe_config;
