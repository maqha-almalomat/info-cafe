-- ============================================================
-- مقهى المعلومات — تقوية الأمان
-- ============================================================
-- 1) قفل مؤقت بعد 5 محاولات دخول فاشلة في 15 دقيقة (بالإيميل و/أو الـIP)، لمدة 15 دقيقة.
-- 2) سياسة كلمة مرور: 8 أحرف على الأقل + حرف + رقم، على تغيير الباسورد وتغيير باسورد الأعضاء.
-- 3) سجل تدقيق مقفول لكل عملية حساسة من رئيس المجلس، مع إعادة كتابة كلمة مروره.
-- 4) سدّ منافذ: إلغاء صلاحيات مش محتاجة (TRUNCATE/REFERENCES/TRIGGER، ودوال داخلية للـanon).
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

-- ---------- 1) محاولات الدخول والأقفال ----------
create table if not exists public.login_attempts (
  id bigserial primary key,
  identifier text not null,
  kind text not null check (kind in ('email','ip')),
  failed_at timestamptz not null default now()
);
create index if not exists login_attempts_lookup on public.login_attempts (identifier, kind, failed_at desc);

create table if not exists public.login_locks (
  identifier text not null,
  kind text not null check (kind in ('email','ip')),
  locked_until timestamptz not null,
  reason text,
  primary key (identifier, kind)
);

-- ---------- 2) سجل التدقيق ----------
create table if not exists public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_alias text,
  action text not null,
  target text,
  detail jsonb,
  ip text
);

alter table public.login_attempts enable row level security;
alter table public.login_locks enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.login_attempts, public.login_locks, public.audit_log from public, anon, authenticated;
revoke all on sequence public.login_attempts_id_seq, public.audit_log_id_seq from public, anon, authenticated;

-- ---------- 3) أدوات مشتركة ----------
-- IP العميل من هيدر الطلب (بيحطه Supabase نفسه، مش العميل)
create or replace function public.cafe_client_ip() returns text
language sql stable as $$
  select nullif(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1), '');
$$;

create or replace function public.cafe_password_ok(p text) returns boolean
language sql immutable as $$
  select char_length(coalesce(p, '')) >= 8
     and coalesce(p, '') ~ '[[:alpha:]]'
     and coalesce(p, '') ~ '[0-9]';
$$;

create or replace function public.cafe_audit(p_action text, p_target text, p_detail jsonb default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.audit_log (actor, actor_alias, action, target, detail, ip)
  values (auth.uid(),
          (select coalesce(p.pseudonym, p.name) from public.profiles p where p.id = auth.uid()),
          p_action, p_target, p_detail, public.cafe_client_ip());
end $$;

-- ---------- 4) فحص الدخول قبل المحاولة ----------
create or replace function public.cafe_login_check(p_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_ip text := public.cafe_client_ip();
  v_fails int;
  v_until timestamptz;
begin
  delete from public.login_attempts where failed_at < now() - interval '1 day';

  select max(l.locked_until) into v_until from public.login_locks l
   where (l.identifier = v_email and l.kind = 'email')
      or (v_ip is not null and l.identifier = v_ip and l.kind = 'ip');

  if v_until is not null and v_until > now() then
    return jsonb_build_object(
      'allowed', false,
      'retry_after_seconds', ceil(extract(epoch from (v_until - now())))::int,
      'message', 'محاولات دخول كتير غلط. جرّب تاني بعد ' || ceil(extract(epoch from (v_until - now())) / 60)::int || ' دقيقة.');
  end if;

  select count(*) into v_fails from public.login_attempts a
   where a.failed_at > now() - interval '15 minutes'
     and ((a.identifier = v_email and a.kind = 'email')
       or (v_ip is not null and a.identifier = v_ip and a.kind = 'ip'));

  if v_fails >= 5 then
    v_until := now() + interval '15 minutes';
    insert into public.login_locks (identifier, kind, locked_until, reason)
    values (v_email, 'email', v_until, 'too_many_failures')
    on conflict (identifier, kind) do update set locked_until = excluded.locked_until, reason = excluded.reason;
    if v_ip is not null then
      insert into public.login_locks (identifier, kind, locked_until, reason)
      values (v_ip, 'ip', v_until, 'too_many_failures')
      on conflict (identifier, kind) do update set locked_until = excluded.locked_until, reason = excluded.reason;
    end if;
    return jsonb_build_object('allowed', false, 'retry_after_seconds', 900,
      'message', 'محاولات دخول كتير غلط. الحساب مقفول 15 دقيقة، جرّب بعدها.');
  end if;

  return jsonb_build_object('allowed', true, 'remaining', 5 - v_fails);
end $$;

create or replace function public.cafe_login_failed(p_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_ip text := public.cafe_client_ip();
  v_fails int;
begin
  insert into public.login_attempts (identifier, kind) values (v_email, 'email');
  if v_ip is not null then insert into public.login_attempts (identifier, kind) values (v_ip, 'ip'); end if;

  select count(*) into v_fails from public.login_attempts a
   where a.failed_at > now() - interval '15 minutes'
     and ((a.identifier = v_email and a.kind = 'email')
       or (v_ip is not null and a.identifier = v_ip and a.kind = 'ip'));

  return jsonb_build_object('remaining', greatest(0, 5 - v_fails));
end $$;

create or replace function public.cafe_login_ok(p_email text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.login_attempts where kind = 'email' and identifier = lower(btrim(coalesce(p_email, '')));
  delete from public.login_locks where kind = 'email' and identifier = lower(btrim(coalesce(p_email, '')));
end $$;

-- ---------- 5) سياسة كلمة المرور على تغيير الباسورد ----------
create or replace function public.cafe_change_own_password(p_current text, p_new text)
returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_password_ok(p_new) then
    perform public.cafe_fail('WEAK_PASSWORD', 'كلمة المرور الجديدة لازم 8 أحرف على الأقل، وفيها حرف ورقم.');
  end if;
  select u.encrypted_password into v_hash from auth.users u where u.id = v_uid;
  if v_hash is null or v_hash <> crypt(coalesce(p_current, ''), v_hash) then
    perform public.cafe_fail('WRONG_PASSWORD', 'كلمة المرور الحالية غلط.');
  end if;
  if crypt(coalesce(p_new, ''), v_hash) = v_hash then
    perform public.cafe_fail('SAME_PASSWORD', 'كلمة المرور الجديدة لازم تكون مختلفة عن القديمة.');
  end if;
  update auth.users set encrypted_password = crypt(p_new, gen_salt('bf')), updated_at = now() where id = v_uid;
  perform public.cafe_audit('change_own_password', v_uid::text, null);
end $$;

-- ---------- 6) تغيير باسورد عضو: بكلمة مرور الرئيس + تسجيل في التدقيق ----------
create or replace function public.cafe_reset_member_password(p_id uuid, p_current text)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_p public.profiles;
  v_chair_hash text;
  v_pw text := '';
  v_i int;
  v_alpha constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;

  -- إعادة كتابة كلمة مرور الرئيس نفسه قبل أي تغيير على حساب حد تاني
  select u.encrypted_password into v_chair_hash from auth.users u where u.id = v_uid;
  if v_chair_hash is null or v_chair_hash <> crypt(coalesce(p_current, ''), v_chair_hash) then
    perform public.cafe_fail('WRONG_PASSWORD', 'كلمة مرورك الحالية غلط. اكتبها صح عشان تأكيد العملية.');
  end if;

  select * into v_p from public.profiles p where p.id = p_id;
  if not found then perform public.cafe_fail('NO_USER', 'العضو غير موجود.'); end if;
  if v_p.id = v_uid then perform public.cafe_fail('SELF_RESET', 'غيّر كلمة مرورك من «كلمة المرور» مش من لوحة الإدارة.'); end if;

  for v_i in 1..10 loop
    v_pw := v_pw || substr(v_alpha, 1 + floor(random() * char_length(v_alpha))::int, 1);
  end loop;
  v_pw := v_pw || (100 + floor(random() * 900))::text;

  update auth.users set encrypted_password = crypt(v_pw, gen_salt('bf')), updated_at = now() where id = p_id;

  perform public.cafe_audit('reset_member_password', p_id::text,
    jsonb_build_object('alias', coalesce(v_p.pseudonym, v_p.name)));

  return jsonb_build_object('id', v_p.id,
                            'pseudonym', coalesce(v_p.pseudonym, v_p.name),
                            'name', v_p.name,
                            'password', v_pw);
end $$;

-- النسخة القديمة (بدون تأكيد كلمة المرور) تتشال خلاص
drop function if exists public.cafe_reset_member_password(uuid);

-- ---------- 7) الدعوات: مفيش دعوة رئيس تاني، وكل إنشاء دعوة بيتسجل ----------
create or replace function public.cafe_create_invite() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_i int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  loop
    v_code := '';
    for v_i in 1..8 loop
      v_code := v_code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    exit when not exists (select 1 from public.invites i where i.code = v_code);
  end loop;
  insert into public.invites (code, role, created_by, created_at)
  values (v_code, 'member', v_uid, public.cafe_now());
  perform public.cafe_audit('create_invite', v_code, null);
  return v_code;
end $$;

-- ---------- 8) صلاحيات الدوال ----------
revoke all on function public.cafe_login_check(text) from public;
revoke all on function public.cafe_login_failed(text) from public;
revoke all on function public.cafe_login_ok(text) from public;
revoke all on function public.cafe_audit(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.cafe_client_ip() from public, anon, authenticated;
grant execute on function public.cafe_login_check(text) to anon, authenticated;
grant execute on function public.cafe_login_failed(text) to anon, authenticated;
grant execute on function public.cafe_login_ok(text) to anon, authenticated;
grant execute on function public.cafe_password_ok(text) to anon, authenticated;
grant execute on function public.cafe_change_own_password(text, text) to authenticated;
grant execute on function public.cafe_reset_member_password(uuid, text) to authenticated;

-- دوال داخلية ما ينفعش تتنادى من بره
revoke all on function public.cafe_pseudonym(uuid) from anon;
revoke all on function public.cafe_require_member() from anon;
revoke all on function public.cafe_chat_open(public.requests) from anon;

-- أدوات اختبار محلية: تتشال من الواجهة نهائيًا (بتفضل للرئيس من SQL Editor لو احتاج)
revoke all on function public.cafe_advance_days(int) from authenticated;
revoke all on function public.cafe_reset_all() from authenticated;

-- صلاحيات مش محتاجة على الجداول
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- للتحقق بعد التنفيذ:
--   select public.cafe_password_ok('abc12345'), public.cafe_password_ok('12345678'), public.cafe_password_ok('abcdefgh');
--   select public.cafe_login_check('test@example.com');
--   select count(*) from pg_policies where schemaname = 'public';
