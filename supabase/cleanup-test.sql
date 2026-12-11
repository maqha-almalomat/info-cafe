-- حذف بيانات الاختبار التي ينشئها scripts/live-test.mjs
-- (الحسابان باسمَي «اختبار أ» و«اختبار ب»). نفّذها من SQL Editor بعد الاختبار.
drop function if exists public.tmp_probe(text);

with victims as (
  select id from public.profiles where name in ('اختبار أ','اختبار ب')
)
delete from public.ledger
 where from_account in (select id::text from victims)
    or to_account   in (select id::text from victims)
    or request_id in (select id from public.requests
                       where requester_id in (select id from victims) or solver_id in (select id from victims));

delete from public.requests
 where requester_id in (select id from public.profiles where name in ('اختبار أ','اختبار ب'))
    or solver_id   in (select id from public.profiles where name in ('اختبار أ','اختبار ب'));

update public.invites set used_by = null, created_by = null where code = 'FOUNDER';
delete from public.invites where created_by in (select id from public.profiles where name in ('اختبار أ','اختبار ب'));

delete from public.profiles where name in ('اختبار أ','اختبار ب');
delete from auth.users where id not in (select id from public.profiles);
update public.cafe_clock set offset_interval = interval '0' where id;
