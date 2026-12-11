-- حذف بيانات اختبار المراحل الاجتماعية (الدردشة، لوحة الإنجاز، الدردشة العامة، البطاقة).
-- الحسابات التجريبية: «دردشة رئيس» (رئيس مجلس مؤقت)، «دردشة صاحب الطلب»، «دردشة المجيب»، «دردشة غريب».
-- لا يمسّ حساب أحمد الحقيقي (احمد / المدير) ولا دعوة FOUNDER.
-- نفّذها من SQL Editor بعد الاختبار. آمنة للتكرار.

-- الدعوات التي أنشأها أو استخدمها حساب تجريبي تُحذف (ما عدا FOUNDER)، وإلا منع المفتاح الأجنبي حذف الملف
update public.invites set used_by = null
 where used_by in (select id from public.profiles
                    where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'));

delete from public.invites
 where code <> 'FOUNDER'
   and (created_by in (select id from public.profiles
                        where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'))
        or used_by in (select id from public.profiles
                        where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب')));

delete from public.requests
 where requester_id in (select id from public.profiles
                         where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'))
    or solver_id in (select id from public.profiles
                      where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'));

delete from public.lounge_messages
 where sender_id in (select id from public.profiles
                      where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'));

-- مهم: السطر الأخير لازم يشترط request_id is not null، وإلا يمسح كل حركات دفتر النقاط
-- (منها الرصيد الابتدائي للأعضاء الحقيقيين) لما جدول الطلبات يبقى فاضي.
delete from public.ledger
 where from_account in (select id::text from public.profiles
                         where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'))
    or to_account in (select id::text from public.profiles
                       where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب'))
    or (request_id is not null and request_id not in (select id from public.requests));

delete from public.invites where code = 'CHAIRTEST1';   -- دعوة رئيس مجلس مؤقتة للاختبار

delete from public.request_messages
 where request_id not in (select id from public.requests);
delete from public.request_chat_reads
 where request_id not in (select id from public.requests);
delete from public.request_events
 where request_id not in (select id from public.requests);
delete from public.meetings
 where request_id not in (select id from public.requests);

delete from public.profiles
 where name in ('دردشة رئيس','دردشة صاحب الطلب','دردشة المجيب','دردشة غريب');
delete from auth.users where id not in (select id from public.profiles);

update public.cafe_clock set offset_interval = interval '0' where id;

select (select count(*) from public.profiles) as profiles,
       (select count(*) from public.requests) as requests,
       (select count(*) from public.request_messages) as chat_messages,
       (select count(*) from public.lounge_messages) as lounge_messages,
       (select count(*) from public.invites where used_by is null) as free_invites,
       (select code from public.invites where used_by is not null order by code limit 1) as used_invite,
       (select offset_interval::text from public.cafe_clock) as clock;
