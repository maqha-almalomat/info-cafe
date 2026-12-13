-- ============================================================
-- قوائم اختيار الأعضاء: الأعضاء الحيّين بس
-- العضو المحذوف أو المعطّل ما يظهرش في أي لستة بيتختار منها مستقبِل
-- (دردشة خاصة، مهمة سرية، أي لستة أعضاء للأعضاء).
-- لستة الإدارة (cafe_members_admin) زي ما هي: لازم رئيس المجلس يشوف
-- المعطّل عشان يقدر يرجّعه.
-- ============================================================

create or replace function public.cafe_members_list()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل دخولك الأول.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'alias', public.cafe_pseudonym(p.id)) order by p.created_at), '[]'::jsonb)
    into v_out
    from public.profiles p
   where p.id <> v_uid
     and p.deleted_at is null
     and p.disabled is not true;
  return v_out;
end $$;
revoke all on function public.cafe_members_list() from public, anon;
grant execute on function public.cafe_members_list() to authenticated;
