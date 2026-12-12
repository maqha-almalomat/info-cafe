-- ============================================================
-- مقهى المعلومات — الهوية والمساءلة
--
-- مواصفات أحمد (٢٠٢٦-١٢-١٢):
-- 1) التسجيل بياخد الاسم الحقيقي والتليفون (إجباري) والبريد.
-- 2) رقم التليفون واحد لكل حساب، ومفروض بفهرس في القاعدة نفسها مش في الفورم.
-- 3) الاسم الحقيقي والتليفون والبريد في جدول مقفول، مفيش وصول مباشر له.
-- 4) رئيس المجلس بس اللي يقراه، وكل قراءة بتتسجل في سجل تدقيق.
-- 5) أي حد تاني — كمال كمان — بيشوف الاسم المستعار بس.
-- 6) الاسم المستعار بيتقفل بعد التسجيل، ومينفعش يتغير.
-- 7) سجل التدقيق ما بيتمسحش مع الحساب.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

-- الجدول المقفول: RLS مفعّل، ومفيش أي سياسة، والصلاحيات مسحوبة من الكل.
create table if not exists public.identity (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  real_name text not null,
  phone text not null,
  email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.identity enable row level security;
revoke all on public.identity from public, anon, authenticated;

-- رقم واحد لكل حساب: الفهرس على الأرقام بس (من غير مسافات ولا شرطات ولا +)
create unique index if not exists identity_phone_digits_uniq
  on public.identity (regexp_replace(phone, '[^0-9]', '', 'g'));

-- سجل قراءات الهوية: من غير مفاتيح خارجية عشان يفضل بعد حذف الحساب
create table if not exists public.identity_audit (
  id bigserial primary key,
  reader_id uuid,
  reader_pseudonym text,
  target_id uuid,
  target_pseudonym text,
  action text not null default 'read',
  at timestamptz not null default now()
);
alter table public.identity_audit enable row level security;
revoke all on public.identity_audit from public, anon, authenticated;

-- الاسم المستعار مقفول بعد التسجيل
create or replace function public.cafe_pseudonym_locked()
returns trigger language plpgsql as $$
begin
  if OLD.pseudonym is not null and NEW.pseudonym is distinct from OLD.pseudonym then
    raise exception 'PSEUDONYM_LOCKED';
  end if;
  return NEW;
end $$;
drop trigger if exists profiles_pseudonym_locked on public.profiles;
create trigger profiles_pseudonym_locked before update on public.profiles
for each row execute function public.cafe_pseudonym_locked();

-- العضو يحفظ هويته (أو يكمّلها لو كان عضو قديم)
create or replace function public.cafe_identity_save(p_real_name text, p_phone text, p_email text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_phone text; v_digits text;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  if length(btrim(coalesce(p_real_name, ''))) < 3 then raise exception 'BAD_NAME'; end if;
  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(v_digits) < 8 or length(v_digits) > 15 then raise exception 'BAD_PHONE'; end if;
  if coalesce(p_email, '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'BAD_EMAIL'; end if;
  v_phone := '+' || v_digits;

  begin
    insert into public.identity (profile_id, real_name, phone, email)
    values (v_me, btrim(p_real_name), v_phone, lower(btrim(p_email)))
    on conflict (profile_id) do update
      set real_name = excluded.real_name, phone = excluded.phone,
          email = excluded.email, updated_at = now();
  exception when unique_violation then
    raise exception 'PHONE_TAKEN';
  end;
  return jsonb_build_object('ok', true, 'phone', v_phone);
end $$;
revoke all on function public.cafe_identity_save(text, text, text) from public, anon;
grant execute on function public.cafe_identity_save(text, text, text) to authenticated;

-- العضو يشوف حالته بس (هل هويته محفوظة ولا لأ) — من غير ما يشوف أي بيانات
create or replace function public.cafe_identity_status()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_has boolean;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select exists(select 1 from public.identity where profile_id = v_me) into v_has;
  return jsonb_build_object('onFile', v_has);
end $$;
revoke all on function public.cafe_identity_status() from public, anon;
grant execute on function public.cafe_identity_status() to authenticated;

-- رئيس المجلس يقرا هوية عضو — وكل قراءة بتتسجل قبل ما ترجع
create or replace function public.cafe_identity_read(p_profile_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_actor_alias text; v_target_alias text; v_row public.identity;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role, pseudonym into v_role, v_actor_alias from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select pseudonym into v_target_alias from public.profiles where id = p_profile_id;
  if v_target_alias is null then raise exception 'NOT_FOUND'; end if;

  insert into public.identity_audit(reader_id, reader_pseudonym, target_id, target_pseudonym, action)
  values (v_actor, v_actor_alias, p_profile_id, v_target_alias, 'read');

  select * into v_row from public.identity where profile_id = p_profile_id;
  if v_row.profile_id is null then
    return jsonb_build_object('pseudonym', v_target_alias, 'onFile', false);
  end if;
  return jsonb_build_object('pseudonym', v_target_alias, 'onFile', true,
    'realName', v_row.real_name, 'phone', v_row.phone, 'email', v_row.email,
    'updatedAt', v_row.updated_at);
end $$;
revoke all on function public.cafe_identity_read(uuid) from public, anon;
grant execute on function public.cafe_identity_read(uuid) to authenticated;

-- سجل قراءات الهوية — لرئيس المجلس بس
create or replace function public.cafe_identity_audit(p_limit int default 50)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('reader', a.reader_pseudonym, 'target', a.target_pseudonym, 'action', a.action, 'at', a.at) order by a.at desc), '[]'::jsonb)
    into v_out
    from (select * from public.identity_audit order by at desc limit greatest(1, least(coalesce(p_limit, 50), 200))) a;
  return v_out;
end $$;
revoke all on function public.cafe_identity_audit(int) from public, anon;
grant execute on function public.cafe_identity_audit(int) to authenticated;

-- الأعضاء القدامى: مين لسه من غير هوية (رئيس المجلس بس)
create or replace function public.cafe_identity_missing()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_out jsonb;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'pseudonym', p.pseudonym) order by p.created_at), '[]'::jsonb)
    into v_out
    from public.profiles p
   where p.deleted_at is null
     and not exists (select 1 from public.identity i where i.profile_id = p.id);
  return v_out;
end $$;
revoke all on function public.cafe_identity_missing() from public, anon;
grant execute on function public.cafe_identity_missing() to authenticated;
