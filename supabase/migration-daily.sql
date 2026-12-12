-- ============================================================
-- مقهى المعلومات — مهمة اليوم (سبب إن العضو يرجع كل يوم)
--
-- الفكرة: كل يوم مهمة واحدة ظاهرة على شاشة المقهى، العضو بيقول خلّصها
-- فياخد نقاطها مرة واحدة في اليوم. كمال يقدر يغيّر نص اليوم أو نقاطه.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.daily_tasks (
  day date primary key,
  text text not null,
  points int not null default 5 check (points between 1 and 50),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint daily_text_len check (char_length(text) between 5 and 200)
);
alter table public.daily_tasks enable row level security;
revoke all on public.daily_tasks from public, anon, authenticated;

create table if not exists public.daily_claims (
  day date not null,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (day, profile_id)
);
alter table public.daily_claims enable row level security;
revoke all on public.daily_claims from public, anon, authenticated;

-- مهمة النهارده (ولو مفيش، بنحط مهمة افتراضية عشان الشاشة ما تبقاش فاضية)
create or replace function public.cafe_daily_today()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_day date := (now() at time zone 'Africa/Cairo')::date;
        v_row public.daily_tasks; v_mine boolean; v_count int;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_row from public.daily_tasks where day = v_day;
  if v_row.day is null then
    insert into public.daily_tasks (day, text, points)
    values (v_day, 'اسأل عضوًا واحدًا في المقهى سؤالًا حقيقيًا، واكتب إيه اللي عرفته.', 5)
    on conflict (day) do nothing;
    select * into v_row from public.daily_tasks where day = v_day;
  end if;
  select exists(select 1 from public.daily_claims where day = v_day and profile_id = v_me) into v_mine;
  select count(*) into v_count from public.daily_claims where day = v_day;
  return jsonb_build_object('day', v_day, 'text', v_row.text, 'points', v_row.points,
    'mine', v_mine, 'count', v_count);
end $$;
revoke all on function public.cafe_daily_today() from public, anon;
grant execute on function public.cafe_daily_today() to authenticated;

-- خلّصتها: نقاط مرة واحدة في اليوم
create or replace function public.cafe_daily_claim()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_day date := (now() at time zone 'Africa/Cairo')::date;
        v_row public.daily_tasks; v_points int;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_row from public.daily_tasks where day = v_day;
  if v_row.day is null then raise exception 'NO_TASK'; end if;
  if exists(select 1 from public.daily_claims where day = v_day and profile_id = v_me) then
    raise exception 'ALREADY_DONE';
  end if;
  insert into public.daily_claims (day, profile_id) values (v_day, v_me);
  v_points := v_row.points;
  insert into public.ledger (request_id, from_account, to_account, amount, reason)
  values (null, 'site', v_me::text, v_points, 'payout');
  return jsonb_build_object('ok', true, 'points', v_points);
end $$;
revoke all on function public.cafe_daily_claim() from public, anon;
grant execute on function public.cafe_daily_claim() to authenticated;

-- كمال يغيّر مهمة النهارده
create or replace function public.cafe_daily_set(p_text text, p_points int default 5)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_day date := (now() at time zone 'Africa/Cairo')::date;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  if char_length(btrim(coalesce(p_text,''))) < 5 then raise exception 'BAD_TEXT'; end if;
  if p_points is null or p_points < 1 or p_points > 50 then raise exception 'BAD_AMOUNT'; end if;
  insert into public.daily_tasks (day, text, points, created_by)
  values (v_day, btrim(p_text), p_points, v_actor)
  on conflict (day) do update set text = excluded.text, points = excluded.points, created_by = excluded.created_by;
  return jsonb_build_object('ok', true, 'day', v_day);
end $$;
revoke all on function public.cafe_daily_set(text, int) from public, anon;
grant execute on function public.cafe_daily_set(text, int) to authenticated;
