-- ============================================================
-- مقهى المعلومات — الرهانات (باب سالم)
--
-- قواعد أحمد (٢٠٢٦-١٢-١٢):
-- 1) سالم يفتح رهان على سؤال له إجابة قاطعة (أه/لأ، أو رقم).
-- 2) العضو يحجز نقاط على توقّعه، من 5 لـ 50.
-- 3) الرهان بيتقفل قبل ما الإجابة تتعرف، ومحدش يقدر يحجز بعده.
-- 4) اللي كان صح بياخد حجزه + نص مجموع حجوزات اللي كانوا غلط. النص التاني بيروح.
-- 5) كمال بيسجّل النتيجة، والنقاط بتتحرك في نفس الدفتر (ledger) — مفيش تعديل مباشر.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.bets (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  kind text not null default 'yesno' check (kind in ('yesno','number')),
  status text not null default 'open' check (status in ('open','closed','settled','void')),
  answer text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  settled_at timestamptz,
  settled_by uuid,
  constraint bets_question_len check (char_length(question) between 5 and 200)
);
alter table public.bets enable row level security;
revoke all on public.bets from public, anon, authenticated;

create table if not exists public.bet_stakes (
  bet_id uuid not null references public.bets(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  prediction text not null,
  amount int not null check (amount between 5 and 50),
  at timestamptz not null default now(),
  primary key (bet_id, profile_id)
);
alter table public.bet_stakes enable row level security;
revoke all on public.bet_stakes from public, anon, authenticated;

-- قائمة الرهانات للعضو: المفتوح، وحجزي، والنتيجة بعد التسوية
create or replace function public.cafe_bets_list()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_out jsonb;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'question', b.question, 'kind', b.kind, 'status', b.status,
      'answer', b.answer, 'createdAt', b.created_at,
      'total', coalesce((select sum(s.amount) from public.bet_stakes s where s.bet_id = b.id), 0),
      'players', coalesce((select count(*) from public.bet_stakes s where s.bet_id = b.id), 0),
      'mine', (select jsonb_build_object('prediction', s.prediction, 'amount', s.amount)
                 from public.bet_stakes s where s.bet_id = b.id and s.profile_id = v_me),
      'winners', case when b.status = 'settled' then
                   coalesce((select jsonb_agg(s.profile_id) from public.bet_stakes s
                              where s.bet_id = b.id and lower(btrim(s.prediction)) = lower(btrim(coalesce(b.answer,'')))), '[]'::jsonb)
                 else null end
    ) order by b.created_at desc), '[]'::jsonb) into v_out
    from public.bets b;
  return v_out;
end $$;
revoke all on function public.cafe_bets_list() from public, anon;
grant execute on function public.cafe_bets_list() to authenticated;

-- سالم يفتح رهان (رئيس المجلس هو اللي بينفّذ بلسانه)
create or replace function public.cafe_bet_create(p_question text, p_kind text default 'yesno')
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_id uuid;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  if p_kind not in ('yesno','number') then raise exception 'BAD_KIND'; end if;
  if char_length(btrim(coalesce(p_question,''))) < 5 then raise exception 'BAD_TEXT'; end if;
  insert into public.bets (question, kind, created_by) values (btrim(p_question), p_kind, v_actor) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.cafe_bet_create(text, text) from public, anon;
grant execute on function public.cafe_bet_create(text, text) to authenticated;

-- العضو يحجز نقاط على توقّعه
create or replace function public.cafe_bet_stake(p_bet_id uuid, p_prediction text, p_amount int)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_me uuid := auth.uid(); v_status text; v_kind text; v_balance int; v_pred text;
begin
  if v_me is null then raise exception 'AUTH_REQUIRED'; end if;
  select status, kind into v_status, v_kind from public.bets where id = p_bet_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status <> 'open' then raise exception 'BET_CLOSED'; end if;
  v_pred := btrim(coalesce(p_prediction, ''));
  if v_kind = 'yesno' then
    if v_pred not in ('نعم','لا') then raise exception 'BAD_PREDICTION'; end if;
  elsif char_length(v_pred) = 0 or char_length(v_pred) > 40 then
    raise exception 'BAD_PREDICTION';
  end if;
  if p_amount is null or p_amount < 5 or p_amount > 50 then raise exception 'BAD_AMOUNT'; end if;
  if exists (select 1 from public.bet_stakes where bet_id = p_bet_id and profile_id = v_me) then
    raise exception 'ALREADY_STAKED';
  end if;
  select coalesce(sum(case when l.to_account = v_me::text then l.amount else -l.amount end), 0)
    into v_balance from public.ledger l where l.from_account = v_me::text or l.to_account = v_me::text;
  if v_balance < p_amount then raise exception 'NO_POINTS'; end if;

  insert into public.bet_stakes (bet_id, profile_id, prediction, amount) values (p_bet_id, v_me, v_pred, p_amount);
  insert into public.ledger (request_id, from_account, to_account, amount, reason)
  values (null, v_me::text, 'site', p_amount, 'hold');
  return jsonb_build_object('ok', true, 'amount', p_amount);
end $$;
revoke all on function public.cafe_bet_stake(uuid, text, int) from public, anon;
grant execute on function public.cafe_bet_stake(uuid, text, int) to authenticated;

-- قفل الرهان قبل ما الإجابة تتعرف
create or replace function public.cafe_bet_close(p_bet_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_status text;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select status into v_status from public.bets where id = p_bet_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status <> 'open' then raise exception 'BET_CLOSED'; end if;
  update public.bets set status = 'closed', closed_at = now() where id = p_bet_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cafe_bet_close(uuid) from public, anon;
grant execute on function public.cafe_bet_close(uuid) to authenticated;

-- كمال يسجّل النتيجة: الصح ياخد حجزه + نص حجوزات الغلط، والنص التاني بيروح
create or replace function public.cafe_bet_settle(p_bet_id uuid, p_answer text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_status text; v_answer text;
        v_lost int; v_winners int; v_pool int; v_share int; v_rest int; r record;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select status into v_status from public.bets where id = p_bet_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status not in ('open','closed') then raise exception 'ALREADY_SETTLED'; end if;
  v_answer := btrim(coalesce(p_answer, ''));
  if char_length(v_answer) = 0 then raise exception 'BAD_TEXT'; end if;

  select coalesce(sum(amount), 0) into v_lost
    from public.bet_stakes where bet_id = p_bet_id and lower(btrim(prediction)) <> lower(v_answer);
  select count(*) into v_winners
    from public.bet_stakes where bet_id = p_bet_id and lower(btrim(prediction)) = lower(v_answer);

  if v_winners > 0 then
    v_pool := floor(v_lost / 2.0);
    v_share := floor(v_pool::numeric / v_winners);
    for r in select profile_id, amount from public.bet_stakes
              where bet_id = p_bet_id and lower(btrim(prediction)) = lower(v_answer) loop
      insert into public.ledger (request_id, from_account, to_account, amount, reason)
      values (null, 'site', r.profile_id::text, r.amount + v_share, 'payout');
    end loop;
    v_rest := v_lost - (v_share * v_winners);
    if v_rest > 0 then
      insert into public.ledger (request_id, from_account, to_account, amount, reason)
      values (null, 'site', 'site', v_rest, 'fee');
    end if;
  end if;

  update public.bets set status = 'settled', answer = v_answer, settled_at = now(), settled_by = v_actor
   where id = p_bet_id;
  insert into public.admin_audit(actor_id, action, target_id, target_pseudonym, detail)
  values (v_actor, 'bet_settle', p_bet_id, null, jsonb_build_object('answer', v_answer, 'winners', v_winners, 'lost', v_lost));
  return jsonb_build_object('ok', true, 'winners', v_winners, 'lost', v_lost, 'share', coalesce(v_share, 0));
end $$;
revoke all on function public.cafe_bet_settle(uuid, text) from public, anon;
grant execute on function public.cafe_bet_settle(uuid, text) to authenticated;

-- إلغاء الرهان: كل حجز بيرجع لأصحابه
create or replace function public.cafe_bet_void(p_bet_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_actor uuid := auth.uid(); v_role text; v_status text; r record;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED'; end if;
  select role into v_role from public.profiles where id = v_actor;
  if v_role is distinct from 'chair' then raise exception 'CHAIR_ONLY'; end if;
  select status into v_status from public.bets where id = p_bet_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status = 'settled' then raise exception 'ALREADY_SETTLED'; end if;
  for r in select profile_id, amount from public.bet_stakes where bet_id = p_bet_id loop
    insert into public.ledger (request_id, from_account, to_account, amount, reason)
    values (null, 'site', r.profile_id::text, r.amount, 'refund');
  end loop;
  update public.bets set status = 'void', settled_at = now(), settled_by = v_actor where id = p_bet_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cafe_bet_void(uuid) from public, anon;
grant execute on function public.cafe_bet_void(uuid) to authenticated;
