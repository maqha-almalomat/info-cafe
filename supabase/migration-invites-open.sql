-- ============================================================
-- الدعوات بقت لكل عضو (قرار أحمد ٢٠٢٦-١٢-١٣)
--
-- قبل كده: إنشاء الدعوة لرئيس المجلس بس.
-- دلوقتي: كل عضو يقدر يدعو، والدعوة بتتسجل بصاحبها (created_by) عشان
-- مهمة «الدعوة الناجحة» (+١٠) تتكتب للي دعا فعلًا.
--
-- سقف بسيط يمنع تحويل الدعوات لباب غش: أقصى ٥ دعوات مفتوحة (غير مستخدمة)
-- لكل عضو. الرقم في cafe_config ويتغير من غير نشر.
-- صلاحيات المدير (رؤية كل الدعوات، الإدارة) ما اتلمستش.
-- ============================================================

alter table public.cafe_config add column if not exists invite_max_open int not null default 5;

create or replace function public.cafe_create_invite() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_i int;
  v_open int;
  v_cap int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل.');
  end if;
  select coalesce(invite_max_open, 5) into v_cap from public.cafe_config;
  select count(*) into v_open from public.invites i where i.created_by = v_uid and i.used_by is null;
  if v_open >= v_cap then
    perform public.cafe_fail('INVITE_LIMIT',
      'عندك ' || v_open || ' دعوات مفتوحة، والحد ' || v_cap || '. استخدم واحدة الأول.');
  end if;
  loop
    v_code := '';
    for v_i in 1..8 loop
      v_code := v_code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    exit when not exists (select 1 from public.invites i where i.code = v_code);
  end loop;
  insert into public.invites (code, role, created_by, created_at)
  values (v_code, 'member', v_uid, public.cafe_now());
  perform public.cafe_audit('create_invite', v_code, jsonb_build_object('by', v_uid::text));
  return v_code;
end $$;

grant execute on function public.cafe_create_invite() to authenticated;

select (select invite_max_open from public.cafe_config) as cap,
       (select count(*) from public.invites) as invites;
