-- مقهى المعلومات — الاسم المستعار والحضور في المقهى
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
--
-- القاعدة: الاسم الحقيقي لا يظهر لأحد إلا رئيس المجلس (كما هو الآن في cafe_view_request).
-- الاسم المستعار هو الاسم الوحيد الذي يراه الأعضاء في المقهى وفي قائمة الحضور.

alter table public.profiles add column if not exists pseudonym text;
create unique index if not exists profiles_pseudonym_lower_idx
  on public.profiles (lower(pseudonym)) where pseudonym is not null;

-- مفتاح واحد: أعرض الأسماء المستعارة في المقهى، أم العدد فقط؟
alter table public.cafe_config add column if not exists presence_show_names boolean not null default true;

-- من كان في المقهى في آخر دقائق
create table if not exists public.cafe_presence (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  last_seen timestamptz not null default now()
);

-- التسجيل: يضيف الاسم المستعار. الوسيط الثالث اختياري حتى لا يتعطل أي عميل قديم.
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

  insert into public.profiles (id, name, pseudonym, role, created_at)
  values (v_uid, v_name, v_alias, v_inv.role, v_at) returning * into v_p;

  update public.invites set used_by = v_uid where code = v_inv.code;
  perform public.cafe_transfer('mint', v_uid::text, v_cfg.initial_points, 'grant', null, v_at);

  return jsonb_build_object('id', v_p.id, 'name', v_p.name,
                            'pseudonym', v_p.pseudonym, 'role', v_p.role);
end $$;

-- نبضة الحضور: يناديها المتصفح كل دقيقة وهو داخل المقهى
create or replace function public.cafe_heartbeat() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then return; end if;
  insert into public.cafe_presence (profile_id, last_seen) values (v_uid, now())
  on conflict (profile_id) do update set last_seen = excluded.last_seen;
end $$;

-- من في المقهى الآن: أسماء مستعارة فقط، ولا اسم حقيقي
create or replace function public.cafe_presence_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_show boolean;
  v_count int;
  v_members jsonb;
  v_me text;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;

  select presence_show_names into v_show from public.cafe_config;

  delete from public.cafe_presence where last_seen < now() - interval '3 minutes';

  select count(*) into v_count from public.cafe_presence;

  select coalesce(p.pseudonym, p.name) into v_me from public.profiles p where p.id = v_uid;

  if v_show then
    select coalesce(jsonb_agg(jsonb_build_object(
             'pseudonym', coalesce(p.pseudonym, p.name),
             'me', p.id = v_uid,
             'chair', p.role = 'chair'
           ) order by p.created_at), '[]'::jsonb)
      into v_members
      from public.cafe_presence pr join public.profiles p on p.id = pr.profile_id;
  else
    v_members := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'mode', case when v_show then 'names' else 'count' end,
    'count', v_count,
    'members', v_members,
    'me_pseudonym', v_me
  );
end $$;

revoke all on function public.cafe_heartbeat() from public, anon;
grant execute on function public.cafe_heartbeat() to authenticated;
revoke all on function public.cafe_presence_list() from public, anon;
grant execute on function public.cafe_presence_list() to authenticated;

select (select count(*) from public.profiles) as profiles,
       (select count(*) from public.cafe_presence) as presence_rows,
       (select presence_show_names from public.cafe_config) as show_names;
