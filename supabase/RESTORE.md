# الرجوع لنسخة احتياطية

النسخ اليومية بتتاخد الساعة ٣ الفجر بتوقيت القاهرة في جدول `public.backups`
(صورة JSON من: البروفايلات، الدعوات، الطلبات، دفتر النقاط، الاجتماعات، المرفقات، إعدادات المقهى).
بنحتفظ بآخر 14 يوم.

## تشوف النسخ الموجودة

```sql
select taken_on, bytes, created_at from public.backups order by taken_on desc;
```

## ترجع لليوم اللي عايزه

الرجوع مش تلقائي — بنعمله بإيد من SQL Editor بعد ما نتأكد إن الحساب (auth user) بتاع كل بروفايل لسه موجود.

```sql
-- 1) خد نسخة من الوضع الحالي الأول (عشان تقدر ترجع عنه)
select public.cafe_backup();

-- 2) شوف اللي في النسخة القديمة
select taken_on, jsonb_array_length(payload->'requests') as requests,
       jsonb_array_length(payload->'profiles') as profiles,
       jsonb_array_length(payload->'ledger') as ledger
  from public.backups where taken_on = '2026-12-11';

-- 3) رجوع الطلبات ودفتر النقاط (الأنسب إن الخطأ كان في البيانات)
begin;
delete from public.requests;
insert into public.requests select * from jsonb_populate_recordset(null::public.requests,
  (select payload->'requests' from public.backups where taken_on = '2026-12-11'));
delete from public.ledger;
insert into public.ledger select * from jsonb_populate_recordset(null::public.ledger,
  (select payload->'ledger' from public.backups where taken_on = '2026-12-11'));
commit;
```

لو محتاج ترجّع البروفايلات أو الدعوات، نفس الطريقة على `profiles` و`invites`.
`cafe_config` سطر واحد: `update public.cafe_config set ...` بالقيم اللي في `payload->'config'`.

## ملاحظات

- حسابات الدخول (`auth.users`) مش جوه النسخة؛ لو الحساب اتحذف لازم يتعمل من جديد قبل رجوع بروفايله.
- ملفات Storage (الصور والفويس) مش جوه النسخة كمان — الجدول بيحتفظ بمساراتها بس.
- قبل أي رجوع، خد نسخة يدوية الأول بـ`select public.cafe_backup();`

## نسخة حسابات الدخول (auth.users)

في نفس كرون الـ٣ صباح بناخد صورة من `auth.users` في `backups_private.auth_users`
(نفس المدة: 14 يوم). الجدول مش مكشوف للـAPI: مفيش أي policy، ومفيش صلاحية لـ`anon` ولا `authenticated`.

```sql
select taken_on, bytes, jsonb_array_length(payload->'users') as users
  from backups_private.auth_users order by taken_on desc;
```

لو حساب اتمسح بالغلط ورجعنا بروفايله، لازم الأول نرجّع حساب الدخول بتاعه. أسهل طريقة آمنة:
تكريت الحساب من Dashboard ← Authentication ← Add user بنفس الإيميل، وبعدين تظبيط
`encrypted_password` من الصورة لو محتاج نفس كلمة المرور القديمة (ده بيتطلب صلاحية postgres في SQL Editor).

**تحذير:** الصورة فيها `encrypted_password` (هاش bcrypt). ممنوع نسخها أو تصديرها لأي مكان
بره المشروع، وممنوع تظهر في أي لوج أو رسالة.

## نسخة احتياطية من المرفقات (الصور والفويس)

الملفات نفسها مش جوه نسخ الداتابيز (النسخ فيها المسارات بس). النسخة دي بتتنفذ من جهازك بحساب رئيس المجلس:

```bash
INFO_CAFE_CHAIR_EMAIL='بريدك' INFO_CAFE_CHAIR_PASSWORD='كلمتك' node scripts/backup-media.mjs
```

- بتنزّل كل مرفق في `backup-media/<التاريخ>/<رقم الطلب>/` ومعاها `manifest.json` فيه المسار الأصلي والحجم وsha256 لكل ملف.
- بتشتغل بحقوق رئيس المجلس بس (هو الوحيد اللي بيشوف مرفقات كل الطلبات)، ومحتاجة نت.
- لو الملف موجود بالفعل في المجلد بتتخطاه، فتقدر تشغّلها كل يوم على نفس المجلد.
- الحدود اللي لازم تعرفها:
  - مش تلقائية — لازم تشغّلها بنفسك (Supabase Free مبيعملش نسخ للـStorage).
  - مابتاخدش ملفات اتحذفت صفوفها من الداتابيز (الملف نفسه ممكن يبقى موجود في الـbucket من غير صف).
  - مابتاخدش إعدادات الـbucket ولا الـpolicies — دول في `supabase/migration-media.sql`.
- الرجوع: ارفع الملفات تاني من لوحة Supabase → Storage → request-media بنفس المسار اللي في `manifest.json`، وبعدين رجّع صفوف `request_media` من نسخة الداتابيز. لو الصف والملف رجعوا بنفس المسار، المرفق بيشتغل زي الأول.

### تنظيف الملفات اليتيمة

Supabase بيمنع حذف `storage.objects` بـSQL ("Direct deletion from storage tables is not allowed").
الملفات اللي صفوفها اتشالت لازم تتحذف من لوحة Supabase → Storage → request-media (اختيار الملفات → Delete)،
أو بـStorage API بجلسة صاحب الملف:

```bash
curl -X DELETE "$SUPABASE_URL/storage/v1/object/request-media" \
  -H "apikey: $ANON" -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"prefixes":["<user-id>/<request-id>/<file>"]}'
```
