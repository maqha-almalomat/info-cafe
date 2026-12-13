-- ============================================================
-- مقهى المعلومات — المهمة السرية (باب كمال) — النسخة الجديدة
--
-- قواعد أحمد (٢٠٢٦-١٢-١٣):
-- 1) العضو اللي عنده ٥٠ نقطة أو أكتر يقدر يعمل مهمة سرية: طلب من عنده،
--    وعليه سعر بالنقاط.
-- 2) بيختار العضو اللي ينفّذها من «الإنجاز» — اللي باين إنه نشيط وسريع.
-- 3) العرض بيروح لرئيس المجلس للموافقة. قبل موافقته ما بيوصلش لحد خالص.
-- 4) بعد الموافقة بيوصل للعضو المختار هو بس، في السري. ما يظهرش على اللوحة،
--    ومحدش تاني بيشوفه.
-- 5) اللي اتبعتله يقدر يقبل أو يعتذر. لو قبل، الاتنين يقدروا يتكلموا في
--    الخاص، والسعر كمان.
-- 6) لو اعتذر، صاحب المهمة يقدر يبعت تاني بسعر أعلى، أو لعضو تاني.
--
-- النقاط (قرار أحمد ٢٠٢٦-١٢-١٣، النسخة الأخيرة):
--   • عشان يعمل مهمة سرية أصلًا، رصيده لازم يغطي السعر اللي بيعرضه. غير كده ما يقدرش يبعتها.
--   • مفيش خصم وقت الإنشاء، ومفيش خصم وقت موافقة رئيس المجلس.
--   • الخصم بيحصل لحظة ما العضو اللي اتبعتله يقبل.
--   • لو رئيس المجلس وافق على سعر ورصيد صاحب المهمة نزل تحت السعر ده قبل القبول،
--     المهمة بتتلغي، وصاحب المهمة بيتغرّم: نقطة تتحوّل للعضو اللي كان مستني
--     (القيمة في cafe_config.secret_penalty_points، مش مكتوبة في الكود).
--   • التفاوض: لو اتفقوا على سعر أعلى، لازم رصيد صاحب المهمة يغطي السعر الجديد
--     لحظة الاتفاق، وإلا الاتفاق ما بيمشيش.
--   • لو العضو اعتذر، المحجوز بيرجع لصاحب المهمة كامل.
--   • الطلبات العادية زي ما هي: الحجز وقت النشر.
--   • لسه مفتوح: إمتى النقاط بتتصرّف للعضو اللي نفّذ (مفيش تصريف تلقائي في الملف ده).
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

-- الحد الأدنى لصاحب المهمة السرية
create or replace function public.cafe_secret_min_author_points() returns int
language sql immutable as $$ select 50 $$;

create table if not exists public.secret_missions (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null default gen_random_uuid(),
  attempt int not null default 1 check (attempt between 1 and 50),
  author_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  text text not null,
  price int not null check (price between 1 and 1000),
  status text not null default 'awaiting_chair'
    check (status in ('awaiting_chair','offered','accepted','refused','chair_rejected','withdrawn','cancelled_short')),
  chair_note text,
  chat_id uuid references public.private_chats(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  responded_at timestamptz,
  shortfall_at timestamptz,
  penalty_points int not null default 0,
  constraint secret_text_len check (char_length(text) between 5 and 300),
  constraint secret_not_self check (author_id <> target_id)
);
create index if not exists secret_target_idx on public.secret_missions (target_id, status, created_at desc);
create index if not exists secret_author_idx on public.secret_missions (author_id, created_at desc);
create index if not exists secret_chair_idx on public.secret_missions (status, created_at);

alter table public.secret_missions add column if not exists shortfall_at timestamptz;
alter table public.secret_missions add column if not exists penalty_points int not null default 0;
alter table public.secret_missions drop constraint if exists secret_missions_status_check;
alter table public.secret_missions add constraint secret_missions_status_check
  check (status in ('awaiting_chair','offered','accepted','refused','chair_rejected','withdrawn','cancelled_short'));

-- غرامة إلغاء المهمة السرية: ١٠ نقاط (قرار أحمد ٢٠٢٦-١٢-١٣)، وقابلة للتغيير من غير كود
alter table public.cafe_config add column if not exists secret_penalty_points int not null default 10;
alter table public.cafe_config alter column secret_penalty_points set default 10;
update public.cafe_config set secret_penalty_points = 10 where secret_penalty_points is distinct from 10;
alter table public.secret_missions enable row level security;
revoke all on public.secret_missions from public, anon, authenticated;

-- ============================================================
-- 1) العضو يعمل عرض: نص + سعر + العضو المختار
-- ============================================================
create or replace function public.cafe_secret_create(p_target uuid, p_text text, p_price int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_target public.profiles;
  v_id uuid;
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
  if public.cafe_balance(v_uid::text) < public.cafe_secret_min_author_points() then
    perform public.cafe_fail('NOT_ENOUGH_POINTS',
      'المهمة السرية للأعضاء اللي عندهم ' || public.cafe_secret_min_author_points() || ' نقطة أو أكتر.');
  end if;
  if public.cafe_balance(v_uid::text) < p_price then
    perform public.cafe_fail('NO_POINTS',
      'رصيدك ' || public.cafe_balance(v_uid::text) || ' نقطة، والسعر اللي كتبته ' || p_price ||
      ' — لازم رصيدك يغطي السعر عشان تبعت المهمة.');
  end if;

  insert into public.secret_missions (author_id, target_id, text, price)
  values (v_uid, p_target, v_text, p_price)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_target.pseudonym);
end $$;
revoke all on function public.cafe_secret_create(uuid, text, int) from public, anon;
grant execute on function public.cafe_secret_create(uuid, text, int) to authenticated;

-- ============================================================
-- 2) اللي اتبعتله: يشوف العروض اللي وصلته
-- ============================================================
create or replace function public.cafe_secret_mine()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'author', public.cafe_pseudonym(m.author_id),
           'chatId', m.chat_id, 'at', public.cafe_ms(m.created_at),
           'respondedAt', public.cafe_ms(m.responded_at)) order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.target_id = v_uid and m.status in ('offered','accepted','refused','cancelled_short');
  return v_out;
end $$;
revoke all on function public.cafe_secret_mine() from public, anon;
grant execute on function public.cafe_secret_mine() to authenticated;

-- ============================================================
-- 3) صاحب المهمة: يشوف اللي بعته وحالته
-- ============================================================
create or replace function public.cafe_secret_authored()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'target', public.cafe_pseudonym(m.target_id), 'targetId', m.target_id,
           'chatId', m.chat_id, 'at', public.cafe_ms(m.created_at),
           'respondedAt', public.cafe_ms(m.responded_at),
           'chairNote', m.chair_note,
           'shortfallAt', public.cafe_ms(m.shortfall_at),
           'penaltyPoints', m.penalty_points,
           'canReoffer', m.status in ('refused','chair_rejected','withdrawn','cancelled_short'))
         order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.author_id = v_uid;
  return v_out;
end $$;
revoke all on function public.cafe_secret_authored() from public, anon;
grant execute on function public.cafe_secret_authored() to authenticated;

-- ============================================================
-- 4) رئيس المجلس: العروض المستنية موافقته
-- ============================================================
create or replace function public.cafe_secret_chair_list()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'text', m.text, 'price', m.price, 'status', m.status,
           'author', public.cafe_pseudonym(m.author_id),
           'target', public.cafe_pseudonym(m.target_id),
           'authorBalance', public.cafe_balance(m.author_id::text),
           'attempt', m.attempt, 'at', public.cafe_ms(m.created_at),
           'respondedAt', public.cafe_ms(m.responded_at))
         order by m.created_at desc), '[]'::jsonb)
    into v_out
    from public.secret_missions m
   where m.status = 'awaiting_chair';
  return v_out;
end $$;
revoke all on function public.cafe_secret_chair_list() from public, anon;
grant execute on function public.cafe_secret_chair_list() to authenticated;

-- ============================================================
-- 5) رئيس المجلس يوافق أو يرفض
-- ============================================================
create or replace function public.cafe_secret_chair_decide(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_row public.secret_missions;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('CHAIR_ONLY', 'ده لرئيس المجلس بس.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'العرض مش موجود.'); end if;
  if v_row.status <> 'awaiting_chair' then perform public.cafe_fail('BAD_STATE', 'العرض ده اتقرر خلاص.'); end if;

  if p_approve then
    -- مفيش حجز هنا: الحجز بيحصل وقت قبول العضو
    update public.secret_missions
       set status = 'offered', approved_at = now(), chair_note = nullif(btrim(coalesce(p_note,'')), '')
     where id = p_id;
  else
    update public.secret_missions
       set status = 'chair_rejected', responded_at = now(), chair_note = nullif(btrim(coalesce(p_note,'')), '')
     where id = p_id;
  end if;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_uid, case when p_approve then 'secret_mission_approve' else 'secret_mission_reject' end,
          v_row.author_id, null,
          jsonb_build_object('mission', p_id, 'price', v_row.price, 'target', v_row.target_id, 'note', p_note));
  return jsonb_build_object('ok', true, 'approved', p_approve);
end $$;
revoke all on function public.cafe_secret_chair_decide(uuid, boolean, text) from public, anon;
grant execute on function public.cafe_secret_chair_decide(uuid, boolean, text) to authenticated;

-- ============================================================
-- 6) اللي اتبعتله: يقبل أو يعتذر
-- قبول = تفتح دردشة خاصة بين الاتنين على طول (ورئيس المجلس بيقراها زي أي دردشة)
-- ============================================================
create or replace function public.cafe_secret_respond(p_id uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_row public.secret_missions;
  v_chat uuid;
  v_title text;
  v_pen int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'العرض مش موجود.'); end if;
  if v_row.target_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'العرض ده مش ليك.'); end if;
  if v_row.status <> 'offered' then perform public.cafe_fail('BAD_STATE', 'العرض ده مش مستني ردك.'); end if;

  if not p_accept then
    -- اعتذار: المحجوز بيرجع لصاحب المهمة كامل
    if public.cafe_balance('escrow:secret:' || v_row.id::text) >= v_row.price then
      perform public.cafe_transfer('escrow:secret:' || v_row.id::text, v_row.author_id::text,
                                   v_row.price, 'refund', null, now());
    end if;
    update public.secret_missions set status = 'refused', responded_at = now() where id = p_id;
    return jsonb_build_object('ok', true, 'accepted', false);
  end if;

  -- الخصم بيحصل هنا: لحظة قبول العضو.
  -- لو رصيد صاحب المهمة ما بقاش يغطي السعر، المهمة بتتلغي وبيتعوّض اللي كان مستني.
  if public.cafe_balance(v_row.author_id::text) < v_row.price then
    select coalesce(c.secret_penalty_points, 1) into v_pen from public.cafe_config c;
    v_pen := least(coalesce(v_pen, 0), public.cafe_balance(v_row.author_id::text));
    if v_pen is null or v_pen < 0 then v_pen := 0; end if;
    if v_pen > 0 then
      perform public.cafe_transfer(v_row.author_id::text, v_uid::text, v_pen, 'payout', null, now());
    end if;
    update public.secret_missions
       set status = 'cancelled_short', responded_at = now(), shortfall_at = now(), penalty_points = v_pen
     where id = p_id;
    return jsonb_build_object('ok', false, 'cancelled', true, 'penalty', v_pen,
      'message', 'العرض اتلغى: رصيد صاحب المهمة ما كانش يغطي السعر وقت القبول. اتحوّل ليك ' || v_pen || ' نقطة تعويض عن وقتك.');
  end if;
  perform public.cafe_transfer(v_row.author_id::text, 'escrow:secret:' || v_row.id::text,
                               v_row.price, 'hold', null, now());

  v_title := 'مهمة سرية: ' || left(v_row.text, 45);
  insert into public.private_chats (title, created_by) values (v_title, v_row.author_id) returning id into v_chat;
  insert into public.private_chat_members (chat_id, profile_id, status, invited_by)
    values (v_chat, v_row.author_id, 'joined', v_row.author_id),
           (v_chat, v_row.target_id, 'joined', v_row.author_id);
  update public.secret_missions
     set status = 'accepted', responded_at = now(), chat_id = v_chat, shortfall_at = null
   where id = p_id;
  return jsonb_build_object('ok', true, 'accepted', true, 'chatId', v_chat);
end $$;
revoke all on function public.cafe_secret_respond(uuid, boolean) from public, anon;
grant execute on function public.cafe_secret_respond(uuid, boolean) to authenticated;

-- ============================================================
-- 6ب) الاتنين اتفقوا على سعر مختلف بعد القبول: الحجز بيتحرّك للسعر الجديد
--     (صاحب المهمة هو اللي بيثبّت السعر المتفق عليه، لأنه هو اللي بيدفع)
-- ============================================================
create or replace function public.cafe_secret_agree_price(p_id uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_row public.secret_missions;
  v_diff int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'العرض مش موجود.'); end if;
  if v_row.author_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'العرض ده مش بتاعك.'); end if;
  if v_row.status <> 'accepted' then perform public.cafe_fail('BAD_STATE', 'السعر بيتظبط بعد ما العضو يقبل بس.'); end if;
  if p_price is null or p_price < 1 or p_price > 1000 then
    perform public.cafe_fail('BAD_PRICE', 'اكتب سعر صحيح بالنقاط.');
  end if;
  if p_price = v_row.price then return jsonb_build_object('ok', true, 'price', p_price, 'changed', false); end if;

  if p_price > v_row.price then
    v_diff := p_price - v_row.price;
    -- لازم يكون قادر يغطي السعر الجديد كله: المحجوز + اللي في رصيده
    if public.cafe_balance('escrow:secret:' || v_row.id::text) + public.cafe_balance(v_uid::text) < p_price then
      perform public.cafe_fail('NO_POINTS', 'رصيدك ما يغطيش السعر الجديد دلوقتي، فما ينفعش توافق عليه.');
    end if;
    perform public.cafe_transfer(v_uid::text, 'escrow:secret:' || v_row.id::text, v_diff, 'hold', null, now());
  else
    v_diff := v_row.price - p_price;
    perform public.cafe_transfer('escrow:secret:' || v_row.id::text, v_uid::text, v_diff, 'refund', null, now());
  end if;
  update public.secret_missions set price = p_price where id = p_id;
  return jsonb_build_object('ok', true, 'price', p_price, 'changed', true);
end $$;
revoke all on function public.cafe_secret_agree_price(uuid, int) from public, anon;
grant execute on function public.cafe_secret_agree_price(uuid, int) to authenticated;

-- ============================================================
-- 7) صاحب المهمة: يعيد العرض بسعر أعلى أو لعضو تاني (بعد الاعتذار/الرفض)
-- ============================================================
create or replace function public.cafe_secret_reoffer(p_id uuid, p_target uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_old public.secret_missions;
  v_target public.profiles;
  v_id uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_old from public.secret_missions where id = p_id;
  if v_old.id is null then perform public.cafe_fail('NOT_FOUND', 'العرض مش موجود.'); end if;
  if v_old.author_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'العرض ده مش بتاعك.'); end if;
  if v_old.status not in ('refused','chair_rejected','withdrawn') then
    perform public.cafe_fail('BAD_STATE', 'العرض ده لسه شغال — استنى الرد.');
  end if;
  if p_target is null or p_target = v_uid then
    perform public.cafe_fail('BAD_TARGET', 'اختار عضو تاني تنفّذ المهمة.');
  end if;
  select * into v_target from public.profiles p
   where p.id = p_target and p.deleted_at is null and p.disabled is not true and p.role = 'member';
  if v_target.id is null then
    perform public.cafe_fail('BAD_TARGET', 'العضو ده مش متاح دلوقتي — اختار غيره.');
  end if;
  if p_price is null or p_price < 1 or p_price > 1000 then
    perform public.cafe_fail('BAD_PRICE', 'اكتب سعر صحيح بالنقاط.');
  end if;
  -- بعد الاعتذار لنفس العضو: لازم سعر أعلى. غير كده السعر حر.
  if v_old.status = 'refused' and p_target = v_old.target_id and p_price <= v_old.price then
    perform public.cafe_fail('PRICE_NOT_HIGHER', 'لو هتبعت لنفس العضو تاني بعد ما اعتذر، لازم السعر يزيد.');
  end if;
  if public.cafe_balance(v_uid::text) < p_price then
    perform public.cafe_fail('NO_POINTS', 'رصيدك ما يكفيش السعر اللي كتبته.');
  end if;

  insert into public.secret_missions (chain_id, attempt, author_id, target_id, text, price)
  values (v_old.chain_id, v_old.attempt + 1, v_uid, p_target, v_old.text, p_price)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'pseudonym', v_target.pseudonym);
end $$;
revoke all on function public.cafe_secret_reoffer(uuid, uuid, int) from public, anon;
grant execute on function public.cafe_secret_reoffer(uuid, uuid, int) to authenticated;

-- ============================================================
-- 8) صاحب المهمة يسحب العرض قبل ما رئيس المجلس يقرر
-- ============================================================
create or replace function public.cafe_secret_withdraw(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_row public.secret_missions;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_row from public.secret_missions where id = p_id for update;
  if v_row.id is null then perform public.cafe_fail('NOT_FOUND', 'العرض مش موجود.'); end if;
  if v_row.author_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'العرض ده مش بتاعك.'); end if;
  if v_row.status not in ('awaiting_chair','offered') then
    perform public.cafe_fail('BAD_STATE', 'العرض مش في انتظار قرار — ما ينفعش يتسحب دلوقتي.');
  end if;
  update public.secret_missions set status = 'withdrawn', responded_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cafe_secret_withdraw(uuid) from public, anon;
grant execute on function public.cafe_secret_withdraw(uuid) to authenticated;

-- ============================================================
-- 9) لوحة الإنجاز: معرّف كل عضو كمان، عشان صاحب المهمة يختار من اللوحة
--    (الاسم المستعار بس هو اللي بيظهر — المعرّف للاختيار مش للعرض)
-- ============================================================
create or replace function public.cafe_leaderboard() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل. اعمل حساب جديد برمز دعوة.');
  end if;

  return coalesce((
    select jsonb_agg(row order by (row->>'solved')::int desc,
                              coalesce((row->>'acceptRate')::numeric, -1) desc,
                              (row->>'pointsEarned')::int desc,
                              row->>'pseudonym')
    from (
      select jsonb_build_object(
        'id', p.id,
        'pseudonym', coalesce(p.pseudonym, p.name),
        'me', p.id = v_uid,
        'chair', p.role = 'chair',
        'joinedAt', public.cafe_ms(p.created_at),
        'solved', p.solved,
        'delivered', coalesce(d.n, 0),
        'accepted', coalesce(a.n, 0),
        'acceptRate', case when coalesce(d.n, 0) > 0
                           then round(coalesce(a.n, 0) * 100.0 / d.n) else null end,
        'pointsEarned', coalesce(e.pts, 0)
      ) as row
      from public.profiles p
      left join lateral (select count(*) as n from public.requests r
                          where r.solver_id = p.id and r.delivered_at is not null) d on true
      left join lateral (select count(*) as n from public.requests r
                          where r.solver_id = p.id and r.accepted_at is not null) a on true
      left join lateral (select sum(l.amount)::int as pts from public.ledger l
                          where l.to_account = p.id::text and l.reason = 'payout') e on true
      where p.deleted_at is null and p.disabled is not true
    ) s
  ), '[]'::jsonb);
end $$;
revoke all on function public.cafe_leaderboard() from public, anon, authenticated;
grant execute on function public.cafe_leaderboard() to authenticated;

-- ============================================================
-- 10) المهمة الأسبوعية القديمة: تتشال من الدنيا
-- ============================================================
delete from public.missions;

select (select count(*) from public.secret_missions) as secret_offers,
       (select count(*) from public.missions) as old_missions;
