-- حذف آثار اختبار الأمان: حسابات «أمن …» و«لقطة قفل …»، ودعوات SEC*/LOCK01،
-- ومسح محاولات الدخول والأقفال وسجل التدقيق التجريبي.
-- لا يمسّ حساب أحمد الحقيقي (احمد / المدير) ولا دعوة FOUNDER. آمن للتكرار.
create temp table _sec as
  select id from public.profiles where name like 'أمن %' or name like 'لقطة قفل%';

delete from public.ledger where from_account in (select id::text from _sec) or to_account in (select id::text from _sec);
delete from public.request_media where request_id in (select id from public.requests where requester_id in (select id from _sec) or solver_id in (select id from _sec));
delete from public.requests where requester_id in (select id from _sec) or solver_id in (select id from _sec);
delete from public.cafe_presence where profile_id in (select id from _sec);
update public.invites set used_by = null where used_by in (select id from _sec);
delete from public.invites where code <> 'FOUNDER'
   and (created_by in (select id from _sec) or used_by in (select id from _sec));
delete from public.profiles where id in (select id from _sec);
delete from auth.users where id not in (select id from public.profiles);
delete from public.invites where code in ('SECCHAIR', 'SECMEMBER', 'SECCHAIR2', 'SECCHAIR3', 'LOCK01');

delete from public.login_attempts;
delete from public.login_locks;
delete from public.audit_log;

select (select count(*) from public.profiles) as profiles,
       (select count(*) from auth.users) as auth_users,
       (select count(*) from public.requests) as requests,
       (select count(*) from public.audit_log) as audit_rows,
       (select count(*) from public.login_locks) as locks,
       (select string_agg(name, ',') from public.profiles) as names,
       (select count(*) from public.invites where used_by is null) as free_invites;
