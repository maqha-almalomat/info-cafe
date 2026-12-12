-- ============================================================
-- مقهى المعلومات — المهمة السرية (باب كمال)
--
-- قواعد أحمد (٢٠٢٦-١٢-١٢):
-- 1) كمال بيدّي كل عضو مهمة، ومحدش يشوف مهمة غيره.
-- 2) المهمة محتاجة فعل جوّه المقهى (يجيب معلومة من عضو، أو يجاوب سؤال).
-- 3) العضو بيقول خلّصها، وكمال بيراجعها وبيدي النقاط.
-- 4) المهمة بتتغيّر كل أسبوع.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  text text not null,
  points int not null default 20 check (points between 5 and 100),
  status text not null default 'assigned' check (status in ('assigned','done','approved','rejected')),
  week text not null,
  assigned_by uuid,
  assigned_at timestamptz not null default now(),
  done_at timestamptz,
  reviewed_at timestamptz,
  review_note text,
  constraint missions_text_len check (char_length(text) between 5 and 300)
);
create unique index if not exists missions_one_per_week on public.missions (profile_id, week);
alter table public.missions enable row level security;
revoke all on public.missions from public, anon, authenticated;

-- مهمتي أنا بس (آخر مهمة في الأسبوع الحالي، وإلا آخر مهمة ليّا)
create or replace function public.cafe_mission_my()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_week text; v_row public.missions;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  v_week := to_char(now(), 'IYYY-"W"IW');
  select * into v_row from public.missions where profile_id = v_me and week = v_week;
  if v_row.id is null then
    select * into v_row from public.missions where profile_id = v_me order by assigned_at desc limit 1;
  end if;
  if v_row.id is null then return null; end if;
  return jsonb_build_object('id', v_row.id, 'text', v_row.text, 'points', v_row.points,
    'status', v_row.status, 'week', v_row.week, 'currentWeek', (v_row.week = v_week),
    'doneAt', v_row.done_at, 'reviewNote', v_row.review_note);
end $$;
revoke all on function public.cafe_mission_my() from public, anon;
grant execute on function public.cafe_mission_my() to authenticated;

-- العضو يقول خلّصها
create or replace function public.cafe_mission_done()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_row public.missions;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_row from public.missions where profile_id = v_me and status in ('assigned','rejected')
    order by assigned_at desc limit 1;
  if v_row.id is null then raise exception 'NO_MISSION'; end if;
  update public.missions set status = 'done', done_at = now() where id = v_row.id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cafe_mission_done() from public, anon;
grant execute on function public.cafe_mission_done() to authenticated;

-- كمال يسلّم مهمة لعضو (واحدة في الأسبوع)
create or replace function public.cafe_mission_assign(p_profile_id uuid, p_text text, p_points int default 20)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_week text; v_alias text; v_id uuid;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select pseudonym into v_alias from public.profiles where id = p_profile_id;
  if v_alias is null then raise exception 'NOT_FOUND'; end if;
  if char_length(btrim(coalesce(p_text,''))) < 5 then raise exception 'BAD_TEXT'; end if;
  if p_points is null or p_points < 5 or p_points > 100 then raise exception 'BAD_AMOUNT'; end if;
  v_week := to_char(now(), 'IYYY-"W"IW');
  insert into public.missions (profile_id, text, points, week, assigned_by)
  values (p_profile_id, btrim(p_text), p_points, v_week, v_actor)
  on conflict (profile_id, week) do update
    set text = excluded.text, points = excluded.points, status = 'assigned',
        assigned_at = now(), assigned_by = excluded.assigned_by, done_at = null, reviewed_at = null
    where public.missions.status <> 'approved'
  returning id into v_id;
  if v_id is null then raise exception 'ALREADY_APPROVED'; end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_alias);
end $$;
revoke all on function public.cafe_mission_assign(uuid, text, int) from public, anon;
grant execute on function public.cafe_mission_assign(uuid, text, int) to authenticated;

-- كمال يراجع: قبول = النقاط تتحرك في الدفتر
create or replace function public.cafe_mission_review(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_row public.missions;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select * into v_row from public.missions where id = p_id;
  if v_row.id is null then raise exception 'NOT_FOUND'; end if;
  if v_row.status not in ('done','assigned','rejected') then raise exception 'ALREADY_REVIEWED'; end if;

  if p_approve then
    update public.missions set status = 'approved', reviewed_at = now(), review_note = p_note where id = p_id;
    insert into public.ledger (request_id, from_account, to_account, amount, reason)
    values (null, 'site', v_row.profile_id::text, v_row.points, 'payout');
  else
    update public.missions set status = 'rejected', reviewed_at = now(), review_note = p_note where id = p_id;
  end if;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_actor, case when p_approve then 'mission_approve' else 'mission_reject' end, v_row.profile_id, null,
          jsonb_build_object('mission', p_id, 'points', v_row.points, 'note', p_note));
  return jsonb_build_object('ok', true, 'approved', p_approve);
end $$;
revoke all on function public.cafe_mission_review(uuid, boolean, text) from public, anon;
grant execute on function public.cafe_mission_review(uuid, boolean, text) to authenticated;

-- كمال يشوف كل المهام وحالتها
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
    from public.missions m join public.profiles p on p.id = m.profile_id;
  return v_out;
end $$;
revoke all on function public.cafe_mission_list() from public, anon;
grant execute on function public.cafe_mission_list() to authenticated;
