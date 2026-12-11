-- ============================================================
-- مقهى المعلومات — المهل تتحرّك على الساعة (pg_cron)
-- ============================================================
-- قبل الملف ده، المهل كانت بتتحرّك بس لما حد يفتح الموقع، لأن cafe_view() بتنادي
-- cafe_tick(). يعني لو محدش فتح الموقع 3 أيام، الطلب المسلَّم مايتقبلش تلقائيًا،
-- والنقاط تفضل محجوزة في الضمان. الملف ده بيخلي قاعدة البيانات نفسها تنادي
-- cafe_tick() كل دقيقة، فالمهل بتمشي لوحدها بدون أي زائر.
--
-- القواعد نفسها ما اتغيرتش: نفس المدد (3 أيام قرار، 3 أيام اعتراض على الرفض،
-- 10 أيام مهلة الاعتراض)، ونفس النسبة، ونفس مسار النزاع. الدالة cafe_tick()
-- هي نفسها اللي الموقع بينادي عليها، فمافيش منطق مكرر.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

create extension if not exists pg_cron;

-- لو الوظيفة موجودة من تشغيل سابق، نشيلها الأول (عشان مايبقاش فيه نسختين)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'cafe_tick') then
    perform cron.unschedule('cafe_tick');
  end if;
end $$;

-- كل دقيقة: أرخص وأدق تكرار متاح. الشغل نفسه خفيف جدًا (حلقة على الطلبات المفتوحة).
select cron.schedule('cafe_tick', '* * * * *', $job$ select public.cafe_tick(); $job$);

-- للتحقق بعد التنفيذ:
--   select jobid, jobname, schedule, active from cron.job;
--   select jobid, status, start_time, return_message from cron.job_run_details order by start_time desc limit 10;
