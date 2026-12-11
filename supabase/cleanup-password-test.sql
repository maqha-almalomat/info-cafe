-- حذف حسابات اختبار كلمة المرور (كلمة سر رئيس / كلمة سر عضو) ودعوة CHAIRTEST1.
-- لا يمسّ حساب أحمد الحقيقي (احمد / المدير) ولا دعوة FOUNDER. آمن للتكرار.
delete from public.ledger
 where from_account in (select id::text from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو'))
    or to_account in (select id::text from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو'));
update public.invites set used_by = null
 where used_by in (select id from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو'));
delete from public.invites
 where code <> 'FOUNDER'
   and (created_by in (select id from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو'))
        or used_by in (select id from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو')));
delete from public.profiles where name in ('كلمة سر رئيس','كلمة سر عضو');
delete from auth.users where id not in (select id from public.profiles);
delete from public.invites where code = 'CHAIRTEST1';

select (select count(*) from public.profiles) as profiles,
       (select count(*) from auth.users) as auth_users,
       (select count(*) from public.requests) as requests,
       (select count(*) from public.invites where used_by is null) as free_invites;
