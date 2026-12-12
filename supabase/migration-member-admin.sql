-- ============================================================
-- مقهى المعلومات — تعطيل وحذف حساب من لوحة الإدارة (رئيس المجلس فقط)
--
-- قرارات أحمد (٢٠٢٦-١٢-١٢):
-- 1) «تعطيل»: الحساب ما يقدرش يدخل تاني، وكل بياناته تفضل زي ما هي.
-- 2) «حذف نهائي»: بيتنفّذ بس بعد ما رئيس المجلس يكتب الاسم المستعار للعضو
--    بالحرف — عشان ما يتمسحش حد بالغلط.
-- 3) اللي العضو سابه بيفضل باسمه المستعار: الطلبات والدردشات والسجل
--    ما بتتمسحش، والصف بيفضل كأثر (tombstone) عشان التاريخ يفضل له صاحب.
-- 4) صف رئيس المجلس نفسه ما ينفعش يتعطّل ولا يتمسح — ما يقفلش نفسه برّه.
-- 5) سجل التدقيق (admin_audit) ما بيتمسحش أبدًا مع الحساب.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

alter table public.profiles add column if not exists disabled boolean not null default false;
alter table public.profiles add column if not exists deleted_at timestamptz;

create table if not exists public.admin_audit (
  id bigserial primary key,
  actor_id uuid,
  action text not null,
  target_id uuid,
  target_pseudonym text,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
alter table public.admin_audit enable row level security;
revoke all on public.admin_audit from public, anon, authenticated;

-- قائمة الأعضاء للإدارة: بترجّع الحالة كمان، ومحدش غير رئيس المجلس بيشوفها
create or replace function public.cafe_members_admin()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'pseudonym', p.pseudonym, 'name', p.name, 'role', p.role,
           'points', (select coalesce(sum(case when l.to_account = p.id::text then l.amount else -l.amount end), 0)
                        from public.ledger l
                       where l.from_account = p.id::text or l.to_account = p.id::text),
           'disabled', p.disabled,
           'deleted', p.deleted_at is not null, 'joinedAt', p.created_at
         ) order by p.created_at), '[]'::jsonb)
    into v_out
    from public.profiles p;
  return v_out;
end $$;
revoke all on function public.cafe_members_admin() from public, anon;
grant execute on function public.cafe_members_admin() to authenticated;

-- تعطيل / تفعيل
create or replace function public.cafe_member_set_disabled(p_target uuid, p_disabled boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_target_role text; v_alias text;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select role, pseudonym into v_target_role, v_alias from public.profiles where id = p_target;
  if v_target_role is null then raise exception 'NOT_FOUND'; end if;
  if v_target_role = 'chair' then raise exception 'CHAIR_LOCKED'; end if;

  update public.profiles set disabled = p_disabled where id = p_target;
  -- المنع الفعلي عند الدخول: الحساب بيتحظر في المصادقة نفسها
  update auth.users
     set banned_until = case when p_disabled then 'infinity'::timestamptz else null end
   where id = p_target;

  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym)
  values (v_actor, case when p_disabled then 'disable' else 'enable' end, p_target, v_alias);

  return jsonb_build_object('ok', true, 'pseudonym', v_alias, 'disabled', p_disabled);
end $$;
revoke all on function public.cafe_member_set_disabled(uuid, boolean) from public, anon;
grant execute on function public.cafe_member_set_disabled(uuid, boolean) to authenticated;

-- حذف نهائي: الاسم المستعار لازم يتكتب بالحرف
create or replace function public.cafe_member_delete(p_target uuid, p_confirm text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_target_role text; v_alias text;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select role, pseudonym into v_target_role, v_alias from public.profiles where id = p_target;
  if v_target_role is null then raise exception 'NOT_FOUND'; end if;
  if v_target_role = 'chair' then raise exception 'CHAIR_LOCKED'; end if;
  if btrim(coalesce(p_confirm, '')) <> v_alias then raise exception 'CONFIRM_MISMATCH'; end if;

  -- الدخول بيتقفل خلاص، والاسم الحقيقي بيتشال، والاسم المستعار بيفضل على التاريخ
  update auth.users set banned_until = 'infinity'::timestamptz where id = p_target;
  update public.profiles
     set disabled = true, deleted_at = now(), name = pseudonym
   where id = p_target;
  update public.invites set used_by = null where used_by = p_target;

  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym)
  values (v_actor, 'delete', p_target, v_alias);

  return jsonb_build_object('ok', true, 'pseudonym', v_alias);
end $$;
revoke all on function public.cafe_member_delete(uuid, text) from public, anon;
grant execute on function public.cafe_member_delete(uuid, text) to authenticated;

-- سجل التدقيق: قراءة لرئيس المجلس بس
create or replace function public.cafe_admin_audit(p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'action', a.action, 'target', a.target_pseudonym, 'at', a.at, 'detail', a.detail
         ) order by a.at desc), '[]'::jsonb)
    into v_out
    from (select * from public.admin_audit order by at desc limit greatest(1, least(coalesce(p_limit, 50), 200))) a;
  return v_out;
end $$;
revoke all on function public.cafe_admin_audit(int) from public, anon;
grant execute on function public.cafe_admin_audit(int) to authenticated;
