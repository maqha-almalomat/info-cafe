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

الملفات نفسها مش جوه نسخ الداتابيز (النسخ فيها المسارات بس). فيه سكربتين للجزء ده:

### ١) الباك أب

```bash
INFO_CAFE_CHAIR_EMAIL='بريد رئيس المجلس' INFO_CAFE_CHAIR_PASSWORD='كلمته' \
  node scripts/backup-media.mjs backup-media/2026-12-12
```

- بيقرأ فهرس المرفقات من الدالة `public.cafe_media_index()` (بترجع للرئيس كل المرفقات، وللعضو مرفقاته بس).
- بينزّل كل ملف في `backup-media/<التاريخ>/<رقم الطلب>/<نوع>-<رقم الصف>.<امتداد>`.
- بيكتب `manifest.json` فيه لكل ملف: رقم الصف في `request_media`، رقم الطلب، صاحب الملف، المسار في المخزن، الحجم، **sha256**، وحالة السحب.
- لو الملف موجود في المجلد قبل كده بيتخطاه (فتقدر تشغّله كل يوم على نفس المجلد).
- بيطلع بكود 1 لو فيه صف مالهاش ملف في المخزن، عشان يبان في أي مهمة مجدولة.

### ٢) الاسترجاع

```bash
# بجلسة صاحب الملف (سياسة الرفع بتمنع أي حد يرفع في مجلد عضو تاني)
INFO_CAFE_USER_EMAIL='بريد العضو' INFO_CAFE_USER_PASSWORD='كلمته' \
  node scripts/restore-media.mjs backup-media/2026-12-12

# أو بمفتاح خدمة (من لوحة Supabase — ميتحطش في الكود ولا في الريبو)
INFO_CAFE_SERVICE_KEY='...' node scripts/restore-media.mjs backup-media/2026-12-12
```

- بيرفع الملفات الناقصة بس، وبعد كل رفع **بينزّله تاني ويقارن sha256** باللي في الـmanifest.
- وبيتأكد إن صف `request_media` لسه موجود وبيشاور على نفس المسار (عن طريق `cafe_request_media`).
- بيطلع بكود 1 لو أي ملف فشل أو أي صف مش لاقي ملفه.

**اتجرب فعليًا في ٢٠٢٦-١٢-١٢:** رفعنا صورة، أخدنا نسخة، مسحنا الملف من الـbucket (الصف فضل في الداتابيز)، الفحص اليومي بلّغ إن فيه ملف ناقص، رجّعناه بالسكربت، واللينك الموقّع رجع 200 وبصمة sha256 مطابقة للنسخة، والفحص رجع نظيف.

### ٣) الفحص اليومي

```bash
INFO_CAFE_CHAIR_EMAIL='...' INFO_CAFE_CHAIR_PASSWORD='...' node scripts/media-audit.mjs
```

- بينادي `public.cafe_media_audit()` وبيقارن عدد الملفات في المخزن بعدد صفوف `request_media`.
- بيطلّع: `missing_files` (صفوف مالهاش ملف = لينكات مكسورة للأعضاء) و`orphan_files` (ملفات مالهاش صف = مساحة مهدورة).
- بيطلع بكود 1 ويعمل تنبيه لو فيه أي فرق.

```sql
-- نفس الفحص من SQL Editor
select public.cafe_media_audit();
```

لو عايزينه تلقائي: Supabase Free مبيعملش نسخ للـStorage، فالفحص لازم يتشغّل من جهاز أو مهمة خارجية (مثلاً GitHub Actions بكلمة سر رئيس المجلس في Secrets).

### ٤) حدود لازم تعرفها

- الباك أب مش تلقائي — لازم يتشغّل (جهاز أو مهمة مجدولة).
- مش بياخد ملفات مالهاش صف في الداتابيز؛ دي بيبلّغ عنها الفحص اليومي كـ`orphan_files` ولازم تتشال بإيد من لوحة Supabase → Storage → request-media (أو بمفتاح خدمة).
- مش بياخد إعدادات الـbucket ولا الـpolicies — دول في `supabase/migration-media.sql` و`migration-security-2.sql`.

### تنظيف الملفات اليتيمة

Supabase بيمنع حذف `storage.objects` بـSQL ("Direct deletion from storage tables is not allowed").
الملفات اللي صفوفها اتشالت لازم تتحذف من لوحة Supabase → Storage → request-media (اختيار الملفات → Delete)،
أو بـStorage API بجلسة صاحب الملف:

```bash
curl -X DELETE "$SUPABASE_URL/storage/v1/object/request-media" \
  -H "apikey: $ANON" -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"prefixes":["<user-id>/<request-id>/<file>"]}'
```
