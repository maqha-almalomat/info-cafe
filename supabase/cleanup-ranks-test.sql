-- حذف حسابات اختبار الرتب واللقطات (رتب %، لقطة %) ودعوات RANKTEST7 / SHOTTEST8.
-- لا يمسّ حساب أحمد الحقيقي (احمد / المدير) ولا دعوة FOUNDER. آمن للتكرار.
delete from public.ledger
 where from_account in (select id::text from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%')
    or to_account in (select id::text from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%');
delete from public.request_media
 where request_id in (select id from public.requests where requester_id in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%'));
delete from public.requests where requester_id in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%')
    or solver_id in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%');
delete from public.cafe_presence where profile_id in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%');
update public.invites set used_by = null where used_by in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%');
delete from public.invites where code <> 'FOUNDER'
   and (created_by in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%')
        or used_by in (select id from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%'));
delete from public.profiles where name like 'رتب %' or name like 'لقطة%' or name like 'لقطة إشعار%' or name like 'لقطة بحث%' or name like 'لقطة إشعار%';
delete from auth.users where id not in (select id from public.profiles);
delete from public.invites where code in ('RANKTEST7', 'SHOTTEST8', 'DAILY1', 'DAILY2', 'INTRO1', 'INTRO2', 'LITE11', 'NOTIF1', 'NOTIF2', 'SEARCH1');

select (select count(*) from public.profiles) as profiles,
       (select count(*) from auth.users) as auth_users,
       (select count(*) from public.requests) as requests,
       (select count(*) from public.invites where used_by is null) as free_invites,
       (select string_agg(name, ',') from public.profiles) as names;
