-- ============================================================
-- مقهى المعلومات — دورة حياة المهمة السرية بعد القبول
--
-- قرارات أحمد (٢٠٢٦-١٢-١٣):
-- 1) مدة اختيارية: صاحب المهمة يحط حد زمني وقت الإنشاء. لو محطّهاش، مفيش وقت.
--    المدة لازم تبان للطرفين على الكارت.
-- 2) المنفّذ عنده فعل «سلّمت» بيسجّل وقت التسليم.
-- 3) من لحظة التسليم، صاحب المهمة عنده ٥ ساعات يوافق أو يعترض، والعدّاد باين.
--    لو ما ردّش → موافقة تلقائية، من غير ما يفتح الموقع.
-- 4) الموافقة (يدوية أو تلقائية) → المحجوز بيتحول لرصيد المنفّذ في الليدجر.
-- 5) الاعتراض بيفتح «طلب شكوى» لرئيس المجلس مربوط بالمهمة (الطرفين، النقاط،
--    المدة، التسليم). رئيس المجلس هو اللي يحكم — مفيش حكم أوتوماتيك.
-- 6) لو المدة خلصت والمنفّذ ما سلّمش: مفيش إجراء أوتوماتيك. المدة بتبقى بند
--    بيتعرض على رئيس المجلس لو اتعملت شكوى.
-- 7) القواعد القديمة زي ما هي: الحجز لحظة القبول، غرامة ١٠ نقاط لو الرصيد قل
--    قبل القبول، الاعتذار بيرجّع المحجوز، والقبول بيفتح الدردشة الخاصة.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

-- مدة المراجعة (٥ ساعات) في الإعدادات مش في الكود
alter table public.cafe_config add column if not exists secret_review_hours int not null default 5;
alter table public.cafe_config alter column secret_review_hours set default 5;
update public.cafe_config set secret_review_hours = 5 where secret_review_hours is distinct from 5;

-- أعمدة دورة الحياة
alter table public.secret_missions add column if not exists deadline_at timestamptz;
alter table public.secret_missions add column if not exists delivered_at timestamptz;
alter table public.secret_missions add column if not exists review_due_at timestamptz;
alter table public.secret_missions add column if not exists approved_at timestamptz;
alter table public.secret_missions add column if not exists auto_approved boolean not null default false;
alter table public.secret_missions add column if not exists disputed_at timestamptz;
alter table public.secret_missions add column if not exists dispute_reason text;
alter table public.secret_missions add column if not exists ruled_at timestamptz;
alter table public.secret_missions add column if not exists ruling_note text;

alter table public.secret_missions drop constraint if exists secret_missions_status_check;
alter table public.secret_missions add constraint secret_missions_status_check
  check (status in ('awaiting_chair','offered','accepted','refused','chair_rejected','withdrawn',
                    'cancelled_short','delivered','approved','disputed','refunded'));

-- ============================================================
-- 1) الموافقة التلقائية بعد مدة المراجعة (بتتنادى من الكرون ومن القراءات)
-- ============================================================
create or replace function public.cafe_secret_sweep()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0; r record;
begin
  for r in select * from public.secret_missions
            where status = 'delivered' and review_due_at is not null and review_due_at <= now()
            for update skip locked
  loop
    perform public.cafe_transfer('escrow:secret:' || r.id::text, r.target_id::text, r.price, 'payout', null, now());
    update public.secret_missions
       set status = 'approved', approved_at = now(), auto_approved = true
     where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.cafe_secret_sweep() from public, anon, authenticated;

-- كل ٥ دقايق كمان، لو الموقع مقفول
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('secret_auto_approve') where exists (select 1 from cron.job where jobname = 'secret_auto_approve');
    perform cron.schedule('secret_auto_approve', '*/5 * * * *', $job$ select public.cafe_secret_sweep(); $job$);
  end if;
exception when others then null;
end $$;

-- ============================================================
-- 2) الإنشاء: مدة اختيارية (بالأيام) — null = من غير مدة
-- ============================================================
create or replace function public.cafe_secret_create(p_target uuid, p_text text, p_price int, p_days int default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_target public.profiles;
  v_id uuid;
  v_deadline timestamptz;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل.');
  end if;
  if p_target is null or p_target = v_uid then
    perform public.cafe_fail('BAD_TARGET', 'اختار عضو تاني تنفّذ المهمة.');
  end if;
  select * into v_target from public.profiles p
   where p.id = p_target and p.deleted_at is null and p.disabled is not true and p.role = 'member';
  if v_target.id is null then
    perform public.cafe_fail('BAD_TARGET', 'العضو ده مش متاح دلوقتي — اختار غيره.');
  end if;
  if char_length(v_text) < 5 then perform public.cafe_fail('BAD_TEXT', 'اكتب المهمة في سطر واضح.'); end if;
  if char_length(v_text) > 300 then perform public.cafe_fail('BAD_TEXT', 'المهمة أطول من ٣٠٠ حرف.'); end if;
  if p_price is null or p_price < 1 or p_price > 1000 then
    perform public.cafe_fail('BAD_PRICE', 'اكتب سعر صحيح بالنقاط.');
  end if;
  if p_days is not null then
    if p_days < 1 or p_days > 60 then
      perform public.cafe_fail('BAD_DEADLINE', 'المدة من يوم لـ ٦٠ يوم، أو سيبها فاضية.');
    end if;
    v_deadline := now() + (p_days || ' days')::interval;
  end if;
  if public.cafe_balance(v_uid::text) < public.cafe_secret_min_author_points() then
    perform public.cafe_fail('NOT_ENOUGH_POINTS',
      'المهمة السرية للأعضاء اللي عندهم ' || public.cafe_secret_min_author_points() || ' نقطة أو أكتر.');
  end if;
  if public.cafe_balance(v_uid::text) < p_price then
    perform public.cafe_fail('NO_POINTS',
      'رصيدك ' || public.cafe_balance(v_uid::text) || ' نقطة، والسعر اللي كتبته ' || p_price ||
      ' — لازم رصيدك يغطي السعر عشان تبعت المهمة.');
  end if;

  insert into public.secret_missions (author_id, target_id, text, price, deadline_at)
  values (v_uid, p_target, v_text, p_price, v_deadline)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_target.pseudonym);
end $$;
revoke all on function public.cafe_secret_create(uuid, text, int, int) from public, anon;
grant execute on function public.cafe_secret_create(uuid, text, int, int) to authenticated;

-- ============================================================
-- 3) المنفّذ يقول «سلّمت» — بيبدأ عدّاد المراجعة
-- ============================================================
create or replace function public.cafe_secret_deliver(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_row public.secret_missions; v_hours int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'المهمة مش موجودة.'); end if;
  if v_row.target_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'المهمة دي مش عليك.'); end if;
  if v_row.status <> 'accepted' then perform public.cafe_fail('BAD_STATE', 'المهمة مش في حالة تسمح بالتسليم.'); end if;
  select coalesce(c.secret_review_hours, 5) into v_hours from public.cafe_config c;
  update public.secret_missions
     set status = 'delivered', delivered_at = now(),
         review_due_at = now() + ((v_hours) || ' hours')::interval
   where id = p_id;
  return jsonb_build_object('ok', true, 'reviewDueAt', public.cafe_ms(now() + ((v_hours) || ' hours')::interval));
end $$;
revoke all on function public.cafe_secret_deliver(uuid) from public, anon;
grant execute on function public.cafe_secret_deliver(uuid) to authenticated;

-- ============================================================
-- 4) صاحب المهمة: يوافق (النقاط تتحول) أو يعترض (شكوى لرئيس المجلس)
-- ============================================================
create or replace function public.cafe_secret_author_decide(p_id uuid, p_approve boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_row public.secret_missions;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'المهمة مش موجودة.'); end if;
  if v_row.author_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'المهمة دي مش بتاعتك.'); end if;
  if v_row.status <> 'delivered' then perform public.cafe_fail('BAD_STATE', 'مفيش تسليم مستني قرارك.'); end if;

  if p_approve then
    perform public.cafe_transfer('escrow:secret:' || v_row.id::text, v_row.target_id::text, v_row.price, 'payout', null, now());
    update public.secret_missions set status = 'approved', approved_at = now(), auto_approved = false where id = p_id;
    return jsonb_build_object('ok', true, 'approved', true);
  end if;

  update public.secret_missions
     set status = 'disputed', disputed_at = now(), dispute_reason = nullif(btrim(coalesce(p_reason,'')), '')
   where id = p_id;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_uid, 'secret_mission_dispute', v_row.target_id, null,
          jsonb_build_object('mission', p_id, 'price', v_row.price, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'approved', false, 'disputed', true);
end $$;
revoke all on function public.cafe_secret_author_decide(uuid, boolean, text) from public, anon;
grant execute on function public.cafe_secret_author_decide(uuid, boolean, text) to authenticated;

-- ============================================================
-- 5) رئيس المجلس يحكم في الشكوى: تحويل للمنفّذ أو رجوع لصاحب المهمة
-- ============================================================
create or replace function public.cafe_secret_chair_rule(p_id uuid, p_release boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_row public.secret_missions;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'المهمة مش موجودة.'); end if;
  if v_row.status <> 'disputed' then perform public.cafe_fail('BAD_STATE', 'مفيش شكوى مفتوحة على المهمة دي.'); end if;

  if p_release then
    perform public.cafe_transfer('escrow:secret:' || v_row.id::text, v_row.target_id::text, v_row.price, 'payout', null, now());
    update public.secret_missions set status = 'approved', approved_at = now(), ruled_at = now(), ruling_note = p_note where id = p_id;
  else
    perform public.cafe_transfer('escrow:secret:' || v_row.id::text, v_row.author_id::text, v_row.price, 'refund', null, now());
    update public.secret_missions set status = 'refunded', ruled_at = now(), ruling_note = p_note where id = p_id;
  end if;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_uid, 'secret_mission_rule', v_row.target_id, null,
          jsonb_build_object('mission', p_id, 'release', p_release, 'price', v_row.price, 'note', p_note));
  return jsonb_build_object('ok', true, 'released', p_release);
end $$;
revoke all on function public.cafe_secret_chair_rule(uuid, boolean, text) from public, anon;
grant execute on function public.cafe_secret_chair_rule(uuid, boolean, text) to authenticated;

-- ============================================================
-- 6) قوائم القراءة: المدة والتسليم والعدّاد + الشكاوى لرئيس المجلس
-- ============================================================
create or replace function public.cafe_secret_mine()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  perform public.cafe_secret_sweep();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'author', public.cafe_pseudonym(m.author_id),
           'chatId', m.chat_id, 'at', public.cafe_ms(m.created_at),
           'deadlineAt', public.cafe_ms(m.deadline_at),
           'deliveredAt', public.cafe_ms(m.delivered_at),
           'reviewDueAt', public.cafe_ms(m.review_due_at),
           'autoApproved', m.auto_approved,
           'disputeReason', m.dispute_reason,
           'rulingNote', m.ruling_note,
           'respondedAt', public.cafe_ms(m.responded_at)) order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.target_id = v_uid and m.status in ('offered','accepted','delivered','approved','refused','cancelled_short','disputed','refunded');
  return v_out;
end $$;
revoke all on function public.cafe_secret_mine() from public, anon;
grant execute on function public.cafe_secret_mine() to authenticated;

create or replace function public.cafe_secret_authored()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  perform public.cafe_secret_sweep();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'target', public.cafe_pseudonym(m.target_id), 'targetId', m.target_id,
           'chatId', m.chat_id, 'at', public.cafe_ms(m.created_at),
           'deadlineAt', public.cafe_ms(m.deadline_at),
           'deliveredAt', public.cafe_ms(m.delivered_at),
           'reviewDueAt', public.cafe_ms(m.review_due_at),
           'autoApproved', m.auto_approved,
           'disputeReason', m.dispute_reason,
           'rulingNote', m.ruling_note,
           'respondedAt', public.cafe_ms(m.responded_at),
           'chairNote', m.chair_note,
           'shortfallAt', public.cafe_ms(m.shortfall_at),
           'penaltyPoints', m.penalty_points,
           'canReoffer', m.status in ('refused','chair_rejected','withdrawn','cancelled_short','refunded'))
         order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.author_id = v_uid;
  return v_out;
end $$;
revoke all on function public.cafe_secret_authored() from public, anon;
grant execute on function public.cafe_secret_authored() to authenticated;

-- رئيس المجلس: العروض المستنية + الشكاوى المفتوحة
create or replace function public.cafe_secret_chair_list()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  perform public.cafe_secret_sweep();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'author', public.cafe_pseudonym(m.author_id),
           'target', public.cafe_pseudonym(m.target_id),
           'authorBalance', public.cafe_balance(m.author_id::text),
           'attempt', m.attempt, 'at', public.cafe_ms(m.created_at),
           'deadlineAt', public.cafe_ms(m.deadline_at),
           'deliveredAt', public.cafe_ms(m.delivered_at),
           'disputedAt', public.cafe_ms(m.disputed_at),
           'disputeReason', m.dispute_reason,
           'respondedAt', public.cafe_ms(m.responded_at))
         order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.status in ('awaiting_chair','disputed');
  return v_out;
end $$;
revoke all on function public.cafe_secret_chair_list() from public, anon;
grant execute on function public.cafe_secret_chair_list() to authenticated;

select public.cafe_secret_sweep() as swept_now;
