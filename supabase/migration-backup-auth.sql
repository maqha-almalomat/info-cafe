-- ============================================================
-- مقهى المعلومات — نسخة يومية من حسابات الدخول (auth.users)
-- ============================================================
-- شبكة أمان لو حصلت مشكلة في الدخول: بناخد صورة يومية من auth.users في schema خاص
-- اسمه backups_private، مش مكشوف للـAPI، ومفيش عليه أي policy ولا صلاحية لأي مستخدم.
-- بتتدخل في نفس كرون الـ٣ صباح، وبتتحفظ 14 يوم زي باقي النسخ.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

create schema if not exists backups_private;

create table if not exists backups_private.auth_users (
  taken_on date primary key,
  payload jsonb not null,
  bytes int not null default 0,
  created_at timestamptz not null default now()
);

create or replace function public.cafe_backup_auth() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_payload jsonb;
  v_bytes int;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id,
           'email', u.email,
           'encrypted_password', u.encrypted_password,
           'email_confirmed_at', u.email_confirmed_at,
           'created_at', u.created_at,
           'updated_at', u.updated_at,
           'last_sign_in_at', u.last_sign_in_at,
           'raw_app_meta_data', u.raw_app_meta_data,
           'raw_user_meta_data', u.raw_user_meta_data
         )), '[]'::jsonb)
    into v_payload
    from auth.users u;

  v_payload := jsonb_build_object('taken_at', now(), 'users', v_payload);
  v_bytes := octet_length(v_payload::text);

  insert into backups_private.auth_users (taken_on, payload, bytes)
  values (current_date, v_payload, v_bytes)
  on conflict (taken_on) do update set payload = excluded.payload, bytes = excluded.bytes, created_at = now();

  delete from backups_private.auth_users where taken_on < current_date - 14;

  return jsonb_build_object('day', current_date, 'users', jsonb_array_length(v_payload->'users'), 'bytes', v_bytes);
end $$;

-- قفل كامل: مفيش وصول من الـAPI ولا من أي مستخدم مسجّل
revoke all on schema backups_private from public, anon, authenticated;
revoke all on all tables in schema backups_private from public, anon, authenticated;
revoke all on function public.cafe_backup_auth() from public, anon, authenticated;
alter table backups_private.auth_users enable row level security;

-- نفس كرون الـ٣ صباح: نسخة البيانات + نسخة الحسابات
select cron.unschedule('cafe_backup') where exists (select 1 from cron.job where jobname = 'cafe_backup');
select cron.schedule('cafe_backup', '0 3 * * *', $cron$select public.cafe_backup(); select public.cafe_backup_auth();$cron$);

-- للتحقق بعد التنفيذ:
--   select public.cafe_backup_auth();
--   select taken_on, bytes, jsonb_array_length(payload->'users') as users from backups_private.auth_users order by taken_on desc limit 5;
--   select jobname, schedule, active, command from cron.job where jobname = 'cafe_backup';
