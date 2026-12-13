-- ============================================================
-- مقهى المعلومات — مهمة سرية يقترحها عضو لعضو تاني (قرار أحمد)
--
-- 1) عضو عنده ٥٠ نقطة أو أكتر يقدر يبعت مهمة سرية لعضو تاني في المقهى.
-- 2) المهمة ما توصلش لحد لحد ما رئيس المجلس يوافق عليها من «الإدارة».
--    لحد ساعتها هي «مستنية» — بيشوفها صاحبها بس.
-- 3) المستقبِل لازم يكون عضو مسجّل (مش محذوف ومش متعطّل).
-- 4) رئيس المجلس يقبل أو يرفض. الرفض بيوصل لصاحب المهمة، وما بيتخصمش منه حاجة.
-- 5) مفيش تكلفة: مهام رئيس المجلس مجانية، ودي زيها.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

alter table public.missions add column if not exists author_id uuid references public.profiles(id) on delete set null;

alter table public.missions drop constraint if exists missions_status_check;
alter table public.missions add constraint missions_status_check
  check (status in ('pending','assigned','done','approved','rejected','denied'));

-- مهمتي أنا بس — المهمة المستنية ما تظهرش للمستقبِل قبل موافقة رئيس المجلس
create or replace function public.cafe_mission_my()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_week text; v_row public.missions;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  v_week := to_char(now(), 'IYYY-"W"IW');
  select * into v_row from public.missions
    where profile_id = v_me and week = v_week and status not in ('pending','denied');
  if v_row.id is null then
    select * into v_row from public.missions
      where profile_id = v_me and status not in ('pending','denied')
      order by assigned_at desc limit 1;
  end if;
  if v_row.id is null then return null; end if;
  return jsonb_build_object('id', v_row.id, 'text', v_row.text, 'points', v_row.points,
    'status', v_row.status, 'week', v_row.week, 'currentWeek', (v_row.week = v_week),
    'doneAt', v_row.done_at, 'reviewNote', v_row.review_note);
end $$;
revoke all on function public.cafe_mission_my() from public, anon;
grant execute on function public.cafe_mission_my() to authenticated;

-- عضو يقترح مهمة سرية لعضو تاني (ببلاش، ومحتاج ٥٠ نقطة)
create or replace function public.cafe_mission_propose(p_target_id uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_role text; v_balance int; v_week text;
        v_alias text; v_id uuid; v_exist public.missions;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_me and deleted_at is null;
  if v_role is null then raise exception 'NOT_MEMBER'; end if;
  if v_role = 'chair' then raise exception 'CHAIR_USES_ASSIGN'; end if;
  select coalesce(sum(case when l.to_account = v_me::text then l.amount else -l.amount end), 0)
    into v_balance from public.ledger l where l.from_account = v_me::text or l.to_account = v_me::text;
  if v_balance < 50 then raise exception 'NEED_50'; end if;
  if p_target_id = v_me then raise exception 'SELF'; end if;
  select pseudonym into v_alias from public.profiles
    where id = p_target_id and deleted_at is null and disabled is not true;
  if v_alias is null then raise exception 'NOT_MEMBER_TARGET'; end if;
  if char_length(btrim(coalesce(p_text,''))) < 5 then raise exception 'BAD_TEXT'; end if;
  if char_length(btrim(p_text)) > 300 then raise exception 'LONG_TEXT'; end if;
  v_week := to_char(now(), 'IYYY-"W"IW');
  select * into v_exist from public.missions where profile_id = p_target_id and week = v_week;
  if v_exist.id is not null and v_exist.status in ('assigned','done','approved') then
    raise exception 'TARGET_HAS_MISSION';
  end if;
  insert into public.missions (profile_id, text, points, week, author_id, status, assigned_at)
  values (p_target_id, btrim(p_text), 20, v_week, v_me, 'pending', now())
  on conflict (profile_id, week) do update
    set text = excluded.text, points = excluded.points, author_id = excluded.author_id,
        status = 'pending', assigned_at = now(), done_at = null, reviewed_at = null, review_note = null
    where public.missions.status not in ('assigned','done','approved')
  returning id into v_id;
  if v_id is null then raise exception 'TARGET_HAS_MISSION'; end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_alias);
end $$;
revoke all on function public.cafe_mission_propose(uuid, text) from public, anon;
grant execute on function public.cafe_mission_propose(uuid, text) to authenticated;

-- اللي أنا بعتّه: صاحب المهمة يشوف حالتها (مستنية / اتقبلت / اترفضت)
create or replace function public.cafe_mission_authored()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_out jsonb;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'text', m.text, 'points', m.points,
           'status', m.status, 'week', m.week, 'to', p.pseudonym, 'note', m.review_note)
           order by m.assigned_at desc), '[]'::jsonb) into v_out
    from public.missions m join public.profiles p on p.id = m.profile_id
    where m.author_id = v_me;
  return v_out;
end $$;
revoke all on function public.cafe_mission_authored() from public, anon;
grant execute on function public.cafe_mission_authored() to authenticated;

-- رئيس المجلس: المهام المستنية موافقته
create or replace function public.cafe_mission_pending()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'text', m.text, 'points', m.points,
           'week', m.week, 'author', pa.pseudonym, 'authorId', m.author_id,
           'target', pt.pseudonym, 'targetId', m.profile_id, 'at', m.assigned_at)
           order by m.assigned_at asc), '[]'::jsonb) into v_out
    from public.missions m
    join public.profiles pt on pt.id = m.profile_id
    left join public.profiles pa on pa.id = m.author_id
    where m.status = 'pending';
  return v_out;
end $$;
revoke all on function public.cafe_mission_pending() from public, anon;
grant execute on function public.cafe_mission_pending() to authenticated;

-- رئيس المجلس يوافق أو يرفض
create or replace function public.cafe_mission_decide(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_row public.missions;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select * into v_row from public.missions where id = p_id;
  if v_row.id is null then raise exception 'NOT_FOUND'; end if;
  if v_row.status <> 'pending' then raise exception 'NOT_PENDING'; end if;
  if p_approve then
    update public.missions
      set status = 'assigned', assigned_by = v_actor, assigned_at = now(), reviewed_at = now(), review_note = p_note
      where id = p_id;
  else
    update public.missions
      set status = 'denied', reviewed_at = now(), review_note = p_note
      where id = p_id;
  end if;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_actor, case when p_approve then 'mission_approve_member' else 'mission_deny_member' end,
          v_row.profile_id, null,
          jsonb_build_object('mission', p_id, 'author', v_row.author_id, 'note', p_note));
  return jsonb_build_object('ok', true, 'approved', p_approve);
end $$;
revoke all on function public.cafe_mission_decide(uuid, boolean, text) from public, anon;
grant execute on function public.cafe_mission_decide(uuid, boolean, text) to authenticated;

-- قائمة مهام رئيس المجلس ما تعرضش المستنية (لها قسمها)
create or replace function public.cafe_mission_list()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'pseudonym', p.pseudonym, 'profileId', m.profile_id,
           'text', m.text, 'points', m.points, 'status', m.status, 'week', m.week, 'doneAt', m.done_at)
           order by m.assigned_at desc), '[]'::jsonb) into v_out
    from public.missions m join public.profiles p on p.id = m.profile_id
    where m.status <> 'pending';
  return v_out;
end $$;
revoke all on function public.cafe_mission_list() from public, anon;
grant execute on function public.cafe_mission_list() to authenticated;
