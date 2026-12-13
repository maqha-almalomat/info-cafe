-- ============================================================
-- مقهى المعلومات — غرامة انتهاء مدة المهمة السرية من غير تسليم
--
-- قرار أحمد (٢٠٢٦-١٢-١٣، النسخة الأخيرة):
-- 1) شرط الجزاء بيتحدد وقت إنشاء المهمة: نسبة من سعر المهمة، افتراضي ٣٠٪،
--    وصاحب الطلب يقدر يغيّرها. النسبة بتتخزن على المهمة نفسها،
--    والـ٣٠٪ الافتراضي في cafe_config.
-- 2) لو المدة خلصت والمنفّذ ما سلّمش: الإسكرو يرجع كامل لصاحب الطلب،
--    والمنفّذ يتحمّل شرط الجزاء ويتحول لصاحب الطلب في الليدجر.
-- 3) لو رصيد المنفّذ ما كفاش: رصيده ينزل بالسالب (دين)، وأي نقاط تيجيه بعد
--    كده تتخصم منه لحد ما يسدد. الرصيد السالب بيبان في «رصيدي».
-- 4) المهمة بتتقفل بحالة واضحة للطرفين، ومفيش شكوى أوتوماتيك.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

alter table public.cafe_config add column if not exists secret_expiry_penalty_percent int not null default 30;
alter table public.cafe_config alter column secret_expiry_penalty_percent set default 30;
update public.cafe_config set secret_expiry_penalty_percent = 30
 where secret_expiry_penalty_percent is distinct from 30;

alter table public.secret_missions add column if not exists penalty_percent int not null default 30;
alter table public.secret_missions add column if not exists expired_at timestamptz;
alter table public.secret_missions add column if not exists penalty_charged int not null default 0;

alter table public.secret_missions drop constraint if exists secret_missions_status_check;
alter table public.secret_missions add constraint secret_missions_status_check
  check (status in ('awaiting_chair','offered','accepted','refused','chair_rejected','withdrawn',
                    'cancelled_short','delivered','approved','disputed','refunded','expired'));

-- سبب جديد في الدفتر: غرامة
alter table public.ledger drop constraint if exists ledger_reason_check;
alter table public.ledger add constraint ledger_reason_check
  check (reason in ('grant','hold','refund','payout','fee','penalty'));

-- ============================================================
-- 1) الإنشاء: نسبة الجزاء (اختيارية، الافتراضي من الإعدادات)
-- ============================================================
create or replace function public.cafe_secret_create(p_target uuid, p_text text, p_price int,
                                                     p_days int default null, p_penalty_percent int default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_target public.profiles;
  v_id uuid;
  v_deadline timestamptz;
  v_pen int;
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
  select coalesce(c.secret_expiry_penalty_percent, 30) into v_pen from public.cafe_config c;
  if p_penalty_percent is not null then
    if p_penalty_percent < 0 or p_penalty_percent > 100 then
      perform public.cafe_fail('BAD_PENALTY', 'نسبة الجزاء من ٠ لـ ١٠٠.');
    end if;
    v_pen := p_penalty_percent;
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

  insert into public.secret_missions (author_id, target_id, text, price, deadline_at, penalty_percent)
  values (v_uid, p_target, v_text, p_price, v_deadline, coalesce(v_pen, 30))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_target.pseudonym);
end $$;
revoke all on function public.cafe_secret_create(uuid, text, int, int, int) from public, anon;
grant execute on function public.cafe_secret_create(uuid, text, int, int, int) to authenticated;

-- ============================================================
-- 2) المكنسة: القبول التلقائي بعد المراجعة + انتهاء المدة من غير تسليم
-- ============================================================
create or replace function public.cafe_secret_sweep()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_n int := 0;
  v_pen int;
  r record;
begin
  -- أ) تسليم مستني مراجعة وعدّت مدتها → موافقة تلقائية ودفع للمنفّذ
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

  -- ب) مدة خلصت والمنفّذ ما سلّمش → الإسكرو يرجع كامل، والمنفّذ يتحمّل الجزاء
  for r in select * from public.secret_missions
            where status = 'accepted' and deadline_at is not null and deadline_at <= now()
            for update skip locked
  loop
    if public.cafe_balance('escrow:secret:' || r.id::text) >= r.price then
      perform public.cafe_transfer('escrow:secret:' || r.id::text, r.author_id::text, r.price, 'refund', null, now());
    end if;
    v_pen := floor(r.price * coalesce(r.penalty_percent, 30) / 100.0)::int;
    if v_pen < 0 then v_pen := 0; end if;
    if v_pen > 0 then
      -- من غير فحص الرصيد: لو ما كفاش، الرصيد بينزل بالسالب (دين يتخصم من اللي جاي)
      insert into public.ledger (request_id, from_account, to_account, amount, reason, at)
      values (null, r.target_id::text, r.author_id::text, v_pen, 'penalty', now());
    end if;
    update public.secret_missions
       set status = 'expired', expired_at = now(), penalty_charged = v_pen
     where id = r.id;
    v_n := v_n + 1;
  end loop;

  return v_n;
end $$;
revoke all on function public.cafe_secret_sweep() from public, anon, authenticated;

-- ============================================================
-- 3) القراءات: النسبة والجزاء وحالة الانتهاء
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
           'penaltyPercent', m.penalty_percent,
           'penaltyCharged', m.penalty_charged,
           'deliveredAt', public.cafe_ms(m.delivered_at),
           'reviewDueAt', public.cafe_ms(m.review_due_at),
           'autoApproved', m.auto_approved,
           'disputeReason', m.dispute_reason,
           'rulingNote', m.ruling_note,
           'respondedAt', public.cafe_ms(m.responded_at)) order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.target_id = v_uid
     and m.status in ('offered','accepted','delivered','approved','refused','cancelled_short','disputed','refunded','expired');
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
           'penaltyPercent', m.penalty_percent,
           'penaltyCharged', m.penalty_charged,
           'deliveredAt', public.cafe_ms(m.delivered_at),
           'reviewDueAt', public.cafe_ms(m.review_due_at),
           'autoApproved', m.auto_approved,
           'disputeReason', m.dispute_reason,
           'rulingNote', m.ruling_note,
           'respondedAt', public.cafe_ms(m.responded_at),
           'chairNote', m.chair_note,
           'shortfallAt', public.cafe_ms(m.shortfall_at),
           'penaltyPoints', m.penalty_points,
           'canReoffer', m.status in ('refused','chair_rejected','withdrawn','cancelled_short','refunded','expired'))
         order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.author_id = v_uid;
  return v_out;
end $$;
revoke all on function public.cafe_secret_authored() from public, anon;
grant execute on function public.cafe_secret_authored() to authenticated;

select public.cafe_secret_sweep() as swept_now,
       (select secret_expiry_penalty_percent from public.cafe_config) as default_penalty_percent;
