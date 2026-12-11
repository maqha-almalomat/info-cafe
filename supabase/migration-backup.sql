-- ============================================================
-- مقهى المعلومات — نسخة احتياطية يومية من الداتابيز
-- ============================================================
-- الفكرة: مفيش وصول لـpg_dump من هنا، فبناخد «صورة» (snapshot) من كل الجداول المهمة
-- كل يوم ٣ الفجر بتوقيت القاهرة، وبنحتفظ بآخر 14 يوم. الرجوع لأي يوم = سطر SQL واحد
-- (الطريقة في supabase/RESTORE.md).
--
-- اللي بيتاخد: البروفايلات، الدعوات، الطلبات، دفتر النقاط، الاجتماعات، المرفقات، إعدادات المقهى.
-- اللي ما بيتاخدش: حسابات الدخول (auth.users) — دي في schema auth وبتتحفظ عند Supabase،
-- ولازم الحساب يكون موجود قبل رجوع البروفايل بتاعه.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

create table if not exists public.backups (
  id bigserial primary key,
  taken_on date not null unique,
  payload jsonb not null,
  bytes int not null default 0,
  created_at timestamptz not null default now()
);

create or replace function public.cafe_backup() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_payload jsonb;
  v_bytes int;
begin
  v_payload := jsonb_build_object(
    'taken_at', now(),
    'config', (select to_jsonb(c) from public.cafe_config c),
    'profiles', coalesce((select jsonb_agg(to_jsonb(p)) from public.profiles p), '[]'::jsonb),
    'invites', coalesce((select jsonb_agg(to_jsonb(i)) from public.invites i), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(to_jsonb(r)) from public.requests r), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(to_jsonb(l)) from public.ledger l), '[]'::jsonb),
    'meetings', coalesce((select jsonb_agg(to_jsonb(m)) from public.meetings m), '[]'::jsonb),
    'request_media', coalesce((select jsonb_agg(to_jsonb(x)) from public.request_media x), '[]'::jsonb)
  );
  v_bytes := octet_length(v_payload::text);

  insert into public.backups (taken_on, payload, bytes)
  values (current_date, v_payload, v_bytes)
  on conflict (taken_on) do update set payload = excluded.payload, bytes = excluded.bytes, created_at = now();

  -- نحتفظ بآخر 14 يوم بس
  delete from public.backups where taken_on < current_date - 14;

  return jsonb_build_object('day', current_date, 'bytes', v_bytes);
end $$;

-- ما ينفعش أي مستخدم عادي ينفّذها أو يقرا النسخ: دي حاجة الإدارة بس
revoke all on function public.cafe_backup() from public, anon, authenticated;
revoke all on table public.backups from public, anon, authenticated;
-- وRLS مقفولة تمامًا: مفيش أي policy، فالوصول للجدول من الـAPI مستحيل
alter table public.backups enable row level security;

-- جدولة يومية ٣:٠٠ ص بتوقيت القاهرة
select cron.unschedule('cafe_backup') where exists (select 1 from cron.job where jobname = 'cafe_backup');
select cron.schedule('cafe_backup', '0 3 * * *', $cron$select public.cafe_backup()$cron$);

-- للتحقق بعد التنفيذ:
--   select public.cafe_backup();
--   select taken_on, bytes, created_at from public.backups order by taken_on desc limit 5;
--   select jobname, schedule, active from cron.job where jobname = 'cafe_backup';
