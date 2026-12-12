-- ============================================================
-- مقهى المعلومات — كمال يكتب مهمة اليوم أو بكرة (أو أي يوم)
--
-- مهمة اليوم ما تبقاش محتاجة حد يلمس القاعدة: كمال يكتب نص اليوم
-- أو الأيام الجاية من لوحة الإدارة، ويشوف اللي مكتوب قدامه.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create or replace function public.cafe_daily_set_day(p_day date, p_text text, p_points int default 5)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  if p_day is null then raise exception 'BAD_DAY'; end if;
  if p_day < v_today then raise exception 'PAST_DAY'; end if;
  if p_day > v_today + 30 then raise exception 'TOO_FAR'; end if;
  if char_length(btrim(coalesce(p_text,''))) < 5 then raise exception 'BAD_TEXT'; end if;
  if p_points is null or p_points < 1 or p_points > 50 then raise exception 'BAD_AMOUNT'; end if;
  insert into public.daily_tasks (day, text, points, created_by)
  values (p_day, btrim(p_text), p_points, v_actor)
  on conflict (day) do update set text = excluded.text, points = excluded.points, created_by = excluded.created_by;
  return jsonb_build_object('ok', true, 'day', p_day);
end $$;
revoke all on function public.cafe_daily_set_day(date, text, int) from public, anon;
grant execute on function public.cafe_daily_set_day(date, text, int) to authenticated;

create or replace function public.cafe_daily_upcoming()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_today date := (now() at time zone 'Africa/Cairo')::date; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'text', d.text, 'points', d.points) order by d.day), '[]'::jsonb)
    into v_out
    from public.daily_tasks d
   where d.day between v_today and v_today + 14;
  return jsonb_build_object('today', v_today, 'tasks', v_out);
end $$;
revoke all on function public.cafe_daily_upcoming() from public, anon;
grant execute on function public.cafe_daily_upcoming() to authenticated;
