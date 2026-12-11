-- مقهى المعلومات — المخطط الكامل على Supabase
-- المرجع للقواعد هو src/domain.js. هذا الملف ينفّذ نفس القواعد داخل قاعدة البيانات نفسها،
-- حتى لا يستطيع أحد من المتصفح تعديل النقاط ولا قراءة هوية الطرف الآخر.
--
-- الفكرة في سطرين:
--   * القراءة: دالة واحدة cafe_view() ترجع للمستخدم ما يُسمح له برؤيته فقط.
--   * الكتابة: دوال فقط (cafe_post_request ... ) وهي التي تكتب في دفتر النقاط.
--   * الجداول: RLS مفعّل عليها، ولا توجد سياسة كتابة لأي مستخدم عادي.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار (if not exists / or replace).

create extension if not exists pgcrypto;

-- ============================================================
-- 1) الإعدادات (نسخة من CONFIG في src/domain.js)
-- ============================================================
create table if not exists public.cafe_config (
  id boolean primary key default true check (id),
  site_cut_percent int not null default 10,
  initial_points int not null default 100,
  decision_days int not null default 3,
  reject_response_days int not null default 3,
  dispute_window_days int not null default 10,
  min_price int not null default 1,
  max_text int not null default 1500
);
insert into public.cafe_config (id) values (true) on conflict do nothing;

-- ساعة تجريبية: أدوات التجربة في تبويب «الإدارة» تقدّم الوقت بدل تعديل البيانات
create table if not exists public.cafe_clock (
  id boolean primary key default true check (id),
  offset_interval interval not null default interval '0'
);
insert into public.cafe_clock (id) values (true) on conflict do nothing;

-- ============================================================
-- 2) الجداول
-- ============================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  role text not null default 'member' check (role in ('chair','member')),
  created_at timestamptz not null default now(),
  solved int not null default 0,
  rejections_made int not null default 0,
  accepts_made int not null default 0,
  constraint profiles_name_len check (char_length(name) between 2 and 30)
);
create unique index if not exists profiles_name_lower_idx on public.profiles (lower(name));

create table if not exists public.invites (
  code text primary key,
  role text not null default 'member' check (role in ('chair','member')),
  created_by uuid references public.profiles(id),
  used_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint invites_code_len check (char_length(code) >= 6)
);
insert into public.invites (code, role) values ('FOUNDER','chair') on conflict (code) do nothing;

create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id),
  solver_id uuid references public.profiles(id),
  text text not null check (char_length(text) between 5 and 1500),
  price int not null check (price >= 1),
  status text not null default 'open'
    check (status in ('open','claimed','delivered','accepted','rejected','disputed','final','resolved','cancelled')),
  answer text,
  reject_reason text,
  dispute_by text,
  dispute_reason text,
  ruling jsonb,
  meeting_id uuid,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  delivered_at timestamptz,
  accepted_at timestamptz,
  rejected_at timestamptz,
  disputed_at timestamptz
);
create index if not exists requests_status_idx on public.requests (status);
create index if not exists requests_requester_idx on public.requests (requester_id);
create index if not exists requests_solver_idx on public.requests (solver_id);

create table if not exists public.request_events (
  id bigserial primary key,
  request_id uuid not null references public.requests(id) on delete cascade,
  at timestamptz not null default now(),
  type text not null,
  by_user uuid,
  meta jsonb not null default '{}'::jsonb
);
create index if not exists request_events_request_idx on public.request_events (request_id);

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  requester_id uuid not null,
  solver_id uuid,
  at timestamptz not null,
  created_at timestamptz not null default now()
);

-- دفتر النقاط: من حساب إلى حساب. لا أحد يكتب فيه من المتصفح؛ الدوال فقط.
create table if not exists public.ledger (
  id bigserial primary key,
  request_id uuid references public.requests(id) on delete set null,
  from_account text not null,
  to_account text not null,
  amount int not null check (amount > 0),
  reason text not null check (reason in ('grant','hold','refund','payout','fee')),
  at timestamptz not null default now()
);
create index if not exists ledger_from_idx on public.ledger (from_account);
create index if not exists ledger_to_idx on public.ledger (to_account);

-- ============================================================
-- 3) الدوال المساعدة (قبل السياسات لأنها تستخدمها)
-- ============================================================
create or replace function public.cafe_fail(p_code text, p_msg text) returns void
language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception using errcode = 'P0001', message = p_msg, detail = p_code;
end $$;

create or replace function public.cafe_now() returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select now() + coalesce((select offset_interval from public.cafe_clock where id), interval '0');
$$;

create or replace function public.cafe_ms(p_ts timestamptz) returns bigint
language sql immutable as $$
  select case when p_ts is null then null else (extract(epoch from p_ts) * 1000)::bigint end;
$$;

create or replace function public.cafe_is_chair() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'chair');
$$;

create or replace function public.cafe_balance(p_account text) returns int
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(case when to_account = p_account then amount
                           when from_account = p_account then -amount else 0 end), 0)::int
  from public.ledger
  where to_account = p_account or from_account = p_account;
$$;

create or replace function public.cafe_transfer(p_from text, p_to text, p_amount int,
                                                p_reason text, p_request uuid, p_at timestamptz)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_amount is null or p_amount <= 0 then
    perform public.cafe_fail('BAD_AMOUNT', 'مقدار النقاط غير صالح.');
  end if;
  if p_from <> 'mint' and public.cafe_balance(p_from) < p_amount then
    perform public.cafe_fail('NO_POINTS', 'رصيد النقاط غير كافٍ.');
  end if;
  insert into public.ledger (request_id, from_account, to_account, amount, reason, at)
  values (p_request, p_from, p_to, p_amount, p_reason, p_at);
end $$;

-- شكل الطلب كما يراه مستخدم معيّن (نفس viewRequest في domain.js)
create or replace function public.cafe_view_request(p_r public.requests, p_viewer uuid, p_chair boolean)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_is_req boolean := (p_r.requester_id = p_viewer);
  v_is_sol boolean := (p_r.solver_id = p_viewer);
  v jsonb;
begin
  v := jsonb_build_object(
    'id', p_r.id, 'text', p_r.text, 'price', p_r.price, 'status', p_r.status,
    'createdAt', public.cafe_ms(p_r.created_at),
    'deliveredAt', public.cafe_ms(p_r.delivered_at),
    'acceptedAt', public.cafe_ms(p_r.accepted_at),
    'rejectedAt', public.cafe_ms(p_r.rejected_at),
    'mine', v_is_req, 'taken', v_is_sol);

  if v_is_req or v_is_sol or p_chair then
    v := v || jsonb_build_object(
      'answer', p_r.answer,
      'rejectReason', p_r.reject_reason,
      'disputeBy', case
          when p_r.dispute_by is null then null
          when p_chair then (case when p_r.dispute_by = p_r.requester_id::text then 'requester' else 'solver' end)
          when p_r.dispute_by = p_viewer::text then 'me'
          else 'other' end,
      'disputeReason', p_r.dispute_reason,
      'ruling', p_r.ruling,
      'meeting', (select jsonb_build_object('id', m.id, 'requestId', m.request_id,
                                            'requesterId', m.requester_id, 'solverId', m.solver_id,
                                            'at', public.cafe_ms(m.at))
                  from public.meetings m where m.id = p_r.meeting_id));
  end if;

  if p_chair then
    v := v || jsonb_build_object(
      'requesterName', (select p.name from public.profiles p where p.id = p_r.requester_id),
      'solverName', (select p.name from public.profiles p where p.id = p_r.solver_id),
      'history', (select coalesce(jsonb_agg(jsonb_build_object('at', public.cafe_ms(e.at), 'type', e.type)
                                            order by e.at), '[]'::jsonb)
                  from public.request_events e where e.request_id = p_r.id));
  end if;

  return v;
end $$;

-- ============================================================
-- 4) RLS: قراءة محدودة، ولا كتابة مباشرة لأي أحد
-- ============================================================
alter table public.profiles       enable row level security;
alter table public.invites        enable row level security;
alter table public.requests       enable row level security;
alter table public.request_events enable row level security;
alter table public.meetings       enable row level security;
alter table public.ledger         enable row level security;
alter table public.cafe_config    enable row level security;
alter table public.cafe_clock     enable row level security;

-- لا يوجد أي grant للكتابة: لا insert / update / delete لأي مستخدم.
revoke all on public.profiles, public.invites, public.requests, public.request_events,
              public.meetings, public.ledger, public.cafe_config, public.cafe_clock
  from anon, authenticated;

-- قراءة آمنة. جدول requests بلا عمودَي الهوية (requester_id / solver_id)
-- حتى لا يستطيع أي عضو قراءة هوية الطرف الآخر منه.
grant select (id, name, role, created_at, solved, rejections_made, accepts_made) on public.profiles to authenticated;
grant select on public.invites to authenticated;
grant select on public.meetings to authenticated;
grant select on public.ledger to authenticated;
grant select (id, text, price, status, answer, reject_reason, dispute_by, dispute_reason,
              ruling, meeting_id, created_at, claimed_at, delivered_at, accepted_at,
              rejected_at, disputed_at)
  on public.requests to authenticated;

drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists profiles_chair_read on public.profiles;
create policy profiles_chair_read on public.profiles
  for select to authenticated using (public.cafe_is_chair());

drop policy if exists requests_party_read on public.requests;
create policy requests_party_read on public.requests
  for select to authenticated using (requester_id = auth.uid() or solver_id = auth.uid());

drop policy if exists requests_chair_read on public.requests;
create policy requests_chair_read on public.requests
  for select to authenticated using (public.cafe_is_chair());

drop policy if exists invites_chair_read on public.invites;
create policy invites_chair_read on public.invites
  for select to authenticated using (public.cafe_is_chair());

drop policy if exists meetings_party_read on public.meetings;
create policy meetings_party_read on public.meetings
  for select to authenticated
  using (requester_id = auth.uid() or solver_id = auth.uid() or public.cafe_is_chair());

drop policy if exists ledger_own_read on public.ledger;
create policy ledger_own_read on public.ledger
  for select to authenticated
  using (from_account = auth.uid()::text or to_account = auth.uid()::text);

-- request_events / cafe_config / cafe_clock: بلا سياسة = لا قراءة مباشرة (تُقرأ عبر الدوال).

-- ============================================================
-- 5) الحسابات والدعوات
-- ============================================================
-- تفحص الدعوة قبل إنشاء الحساب (تُستدعى بدون جلسة)
create or replace function public.cafe_invite_status(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.invites;
begin
  select * into v from public.invites where code = upper(btrim(coalesce(p_code, '')));
  if not found then return jsonb_build_object('valid', false, 'reason', 'BAD_INVITE'); end if;
  if v.used_by is not null then return jsonb_build_object('valid', false, 'reason', 'INVITE_USED'); end if;
  return jsonb_build_object('valid', true, 'role', v.role);
end $$;

create or replace function public.cafe_register(p_name text, p_invite text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_inv public.invites;
  v_cfg public.cafe_config;
  v_at timestamptz := public.cafe_now();
  v_p public.profiles;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;

  select * into v_p from public.profiles where id = v_uid;
  if found then
    return jsonb_build_object('id', v_p.id, 'name', v_p.name, 'role', v_p.role);
  end if;

  select * into v_cfg from public.cafe_config;

  if char_length(v_name) < 2 or char_length(v_name) > 30 then
    perform public.cafe_fail('BAD_NAME', 'الاسم من 2 إلى 30 حرفًا.');
  end if;
  if exists (select 1 from public.profiles p where lower(p.name) = lower(v_name)) then
    perform public.cafe_fail('NAME_TAKEN', 'الاسم مستخدم.');
  end if;

  select * into v_inv from public.invites
   where code = upper(btrim(coalesce(p_invite, ''))) for update;
  if not found then perform public.cafe_fail('BAD_INVITE', 'رابط الدعوة غير صالح.'); end if;
  if v_inv.used_by is not null then perform public.cafe_fail('INVITE_USED', 'رابط الدعوة استُخدم من قبل.'); end if;

  insert into public.profiles (id, name, role, created_at)
  values (v_uid, v_name, v_inv.role, v_at) returning * into v_p;

  update public.invites set used_by = v_uid where code = v_inv.code;
  perform public.cafe_transfer('mint', v_uid::text, v_cfg.initial_points, 'grant', null, v_at);

  return jsonb_build_object('id', v_p.id, 'name', v_p.name, 'role', v_p.role);
end $$;

create or replace function public.cafe_create_invite() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_i int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  loop
    v_code := '';
    for v_i in 1..8 loop
      v_code := v_code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    exit when not exists (select 1 from public.invites i where i.code = v_code);
  end loop;
  insert into public.invites (code, role, created_by, created_at)
  values (v_code, 'member', v_uid, public.cafe_now());
  return v_code;
end $$;

-- ============================================================
-- 6) دورة الطلب
-- ============================================================
create or replace function public.cafe_post_request(p_text text, p_price int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.cafe_config;
  v_text text := btrim(coalesce(p_text, ''));
  v_at timestamptz := public.cafe_now();
  v_r public.requests;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'المستخدم غير موجود.');
  end if;
  select * into v_cfg from public.cafe_config;

  if char_length(v_text) < 5 then perform public.cafe_fail('BAD_TEXT', 'نص الطلب قصير جدًا.'); end if;
  if char_length(v_text) > v_cfg.max_text then
    perform public.cafe_fail('BAD_TEXT', 'نص الطلب أطول من ' || v_cfg.max_text || ' حرفًا.');
  end if;
  if p_price is null or p_price < v_cfg.min_price then
    perform public.cafe_fail('BAD_PRICE', 'السعر لازم يكون رقمًا صحيحًا موجبًا.');
  end if;
  if public.cafe_balance(v_uid::text) < p_price then
    perform public.cafe_fail('NO_POINTS', 'رصيدك لا يكفي لهذا السعر.');
  end if;

  insert into public.requests (requester_id, text, price, status, created_at)
  values (v_uid, v_text, p_price, 'open', v_at) returning * into v_r;

  perform public.cafe_transfer(v_uid::text, 'escrow:' || v_r.id::text, p_price, 'hold', v_r.id, v_at);
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'posted', v_uid);
  return jsonb_build_object('id', v_r.id);
end $$;

create or replace function public.cafe_cancel_request(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'ليس طلبك.'); end if;
  if v_r.status <> 'open' then perform public.cafe_fail('BAD_STATE', 'لا يمكن الإلغاء بعد أخذ الطلب.'); end if;
  perform public.cafe_transfer('escrow:' || v_r.id::text, v_uid::text, v_r.price, 'refund', v_r.id, v_at);
  update public.requests set status = 'cancelled' where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'cancelled', v_uid);
end $$;

create or replace function public.cafe_claim_request(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'المستخدم غير موجود.');
  end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'open' then perform public.cafe_fail('BAD_STATE', 'الطلب غير متاح.'); end if;
  if v_r.requester_id = v_uid then perform public.cafe_fail('SELF_CLAIM', 'لا يمكنك أخذ طلبك أنت.'); end if;
  update public.requests set status = 'claimed', solver_id = v_uid, claimed_at = v_at where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'claimed', v_uid);
end $$;

create or replace function public.cafe_release_claim(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'claimed' or v_r.solver_id <> v_uid then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك التخلي عن هذا الطلب.');
  end if;
  update public.requests set status = 'open', solver_id = null, claimed_at = null where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'released', v_uid);
end $$;

create or replace function public.cafe_deliver_answer(p_id uuid, p_text text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
  v_cfg public.cafe_config; v_text text := btrim(coalesce(p_text, ''));
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'claimed' or v_r.solver_id <> v_uid then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك تسليم إجابة لهذا الطلب.');
  end if;
  if char_length(v_text) < 2 then perform public.cafe_fail('BAD_TEXT', 'الإجابة قصير جدًا.'); end if;
  if char_length(v_text) > v_cfg.max_text then
    perform public.cafe_fail('BAD_TEXT', 'الإجابة أطول من ' || v_cfg.max_text || ' حرفًا.');
  end if;
  update public.requests set answer = v_text, status = 'delivered', delivered_at = v_at where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'delivered', v_uid);
end $$;

create or replace function public.cafe_accept_answer(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid or v_r.status <> 'delivered' then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك قبول هذه الإجابة الآن.');
  end if;
  update public.requests set status = 'accepted', accepted_at = v_at where id = v_r.id;
  update public.profiles set accepts_made = accepts_made + 1 where id = v_uid;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'accepted', v_uid);
end $$;

create or replace function public.cafe_reject_answer(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid or v_r.status <> 'delivered' then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك رفض هذه الإجابة الآن.');
  end if;
  if char_length(v_reason) < 3 then perform public.cafe_fail('BAD_TEXT', 'سبب الرفض قصير جدًا.'); end if;
  update public.requests
     set reject_reason = v_reason, status = 'rejected', rejected_at = v_at
   where id = v_r.id;
  update public.profiles set rejections_made = rejections_made + 1 where id = v_uid;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'rejected', v_uid);
end $$;

create or replace function public.cafe_accept_rejection(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'rejected' or v_r.solver_id <> v_uid then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك هذا الإجراء.');
  end if;
  update public.requests
     set status = 'open', solver_id = null, answer = null, claimed_at = null,
         delivered_at = null, rejected_at = null, reject_reason = null
   where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'reopened', v_uid);
end $$;

create or replace function public.cafe_object_rejection(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'rejected' or v_r.solver_id <> v_uid then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك الاعتراض الآن.');
  end if;
  if char_length(v_reason) < 3 then perform public.cafe_fail('BAD_TEXT', 'سبب الاعتراض قصير جدًا.'); end if;
  update public.requests
     set status = 'disputed', dispute_by = v_uid::text, dispute_reason = v_reason, disputed_at = v_at
   where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'disputed', v_uid);
end $$;

create or replace function public.cafe_report_wrong(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_at timestamptz := public.cafe_now();
  v_cfg public.cafe_config; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid or v_r.status <> 'accepted' then
    perform public.cafe_fail('BAD_STATE', 'لا يمكنك الإبلاغ الآن.');
  end if;
  if v_at >= v_r.accepted_at + make_interval(days => v_cfg.dispute_window_days) then
    perform public.cafe_fail('WINDOW_CLOSED', 'انتهت مهلة الاعتراض.');
  end if;
  if char_length(v_reason) < 3 then perform public.cafe_fail('BAD_TEXT', 'سبب الإبلاغ قصير جدًا.'); end if;
  update public.requests
     set status = 'disputed', dispute_by = v_uid::text, dispute_reason = v_reason, disputed_at = v_at
   where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user) values (v_r.id, v_at, 'disputed', v_uid);
end $$;

-- ============================================================
-- 7) التسوية والنزاعات
-- ============================================================
create or replace function public.cafe_settle(p_id uuid, p_gross int, p_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_r public.requests;
  v_cfg public.cafe_config;
  v_fee int;
  v_net int;
  v_back int;
  v_esc text;
begin
  select * into v_r from public.requests where id = p_id;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  select * into v_cfg from public.cafe_config;
  v_esc := 'escrow:' || v_r.id::text;
  v_fee := floor(p_gross * v_cfg.site_cut_percent / 100.0)::int;
  v_net := p_gross - v_fee;
  v_back := v_r.price - p_gross;

  if v_net > 0 then perform public.cafe_transfer(v_esc, v_r.solver_id::text, v_net, 'payout', v_r.id, p_at); end if;
  if v_fee > 0 then perform public.cafe_transfer(v_esc, 'site', v_fee, 'fee', v_r.id, p_at); end if;
  if v_back > 0 then perform public.cafe_transfer(v_esc, v_r.requester_id::text, v_back, 'refund', v_r.id, p_at); end if;
  if p_gross > 0 then update public.profiles set solved = solved + 1 where id = v_r.solver_id; end if;

  return jsonb_build_object('net', v_net, 'fee', v_fee, 'back', v_back);
end $$;

create or replace function public.cafe_schedule_meeting(p_id uuid, p_at_ms bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_m public.meetings;
  v_now timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'disputed' then perform public.cafe_fail('BAD_STATE', 'لا يوجد نزاع على هذا الطلب.'); end if;
  if p_at_ms is null then perform public.cafe_fail('BAD_TIME', 'موعد غير صالح.'); end if;

  insert into public.meetings (request_id, requester_id, solver_id, at, created_at)
  values (v_r.id, v_r.requester_id, v_r.solver_id, to_timestamp(p_at_ms / 1000.0), v_now)
  returning * into v_m;

  update public.requests set meeting_id = v_m.id where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user, meta)
  values (v_r.id, v_now, 'meeting', v_uid, jsonb_build_object('at', p_at_ms));

  return jsonb_build_object('id', v_m.id, 'requestId', v_m.request_id, 'at', public.cafe_ms(v_m.at));
end $$;

create or replace function public.cafe_rule_dispute(p_id uuid, p_outcome text, p_share int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_r public.requests; v_gross int; v_res jsonb; v_ruling jsonb;
  v_now timestamptz := public.cafe_now();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  select * into v_r from public.requests where id = p_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.status <> 'disputed' then perform public.cafe_fail('BAD_STATE', 'لا يوجد نزاع على هذا الطلب.'); end if;

  if p_outcome = 'solver' then v_gross := v_r.price;
  elsif p_outcome = 'requester' then v_gross := 0;
  elsif p_outcome = 'split' then
    if p_share is null or p_share < 1 or p_share >= v_r.price then
      perform public.cafe_fail('BAD_SHARE', 'حصة مقدم الإجابة لازم تكون بين 1 وأقل من السعر.');
    end if;
    v_gross := p_share;
  else
    perform public.cafe_fail('BAD_OUTCOME', 'قرار غير معروف.');
  end if;

  v_res := public.cafe_settle(v_r.id, v_gross, v_now);
  v_ruling := v_res || jsonb_build_object('outcome', p_outcome, 'gross', v_gross,
                                          'by', v_uid, 'at', public.cafe_ms(v_now));
  update public.requests set status = 'resolved', ruling = v_ruling where id = v_r.id;
  insert into public.request_events (request_id, at, type, by_user, meta)
  values (v_r.id, v_now, 'ruled', v_uid, jsonb_build_object('outcome', p_outcome));
  return v_ruling;
end $$;

-- ============================================================
-- 8) مرور الوقت: قبول تلقائي، إعادة فتح، تسوية نهائية
-- ============================================================
create or replace function public.cafe_tick() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cfg public.cafe_config;
  v_now timestamptz := public.cafe_now();
  r public.requests;
  v_n int := 0;
  v_due timestamptz;
begin
  select * into v_cfg from public.cafe_config;
  for r in select * from public.requests
            where status in ('delivered','rejected','accepted') loop
    if r.status = 'delivered' then
      v_due := r.delivered_at + make_interval(days => v_cfg.decision_days);
      if v_now >= v_due then
        update public.requests set status = 'accepted', accepted_at = v_due where id = r.id;
        insert into public.request_events (request_id, at, type) values (r.id, v_due, 'accepted');
        v_n := v_n + 1;
      end if;
    elsif r.status = 'rejected' then
      v_due := r.rejected_at + make_interval(days => v_cfg.reject_response_days);
      if v_now >= v_due then
        update public.requests
           set status = 'open', solver_id = null, answer = null, claimed_at = null,
               delivered_at = null, rejected_at = null, reject_reason = null
         where id = r.id;
        insert into public.request_events (request_id, at, type) values (r.id, v_now, 'reopened');
        v_n := v_n + 1;
      end if;
    elsif r.status = 'accepted' then
      v_due := r.accepted_at + make_interval(days => v_cfg.dispute_window_days);
      if v_now >= v_due then
        perform public.cafe_settle(r.id, r.price, v_due);
        update public.requests set status = 'final' where id = r.id;
        insert into public.request_events (request_id, at, type) values (r.id, v_now, 'final');
        v_n := v_n + 1;
      end if;
    end if;
  end loop;
  return v_n;
end $$;

-- ============================================================
-- 9) القراءة: كل ما تحتاجه الواجهة في نداء واحد
-- ============================================================
create or replace function public.cafe_view() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_chair boolean;
begin
  if v_uid is null then return jsonb_build_object('me', null); end if;
  perform public.cafe_tick();
  select * into v_me from public.profiles where id = v_uid;
  if not found then return jsonb_build_object('me', null); end if;
  v_chair := (v_me.role = 'chair');

  return jsonb_build_object(
    'me', jsonb_build_object(
      'id', v_me.id, 'name', v_me.name, 'role', v_me.role,
      'createdAt', public.cafe_ms(v_me.created_at),
      'stats', jsonb_build_object('solved', v_me.solved,
                                  'rejectionsMade', v_me.rejections_made,
                                  'acceptsMade', v_me.accepts_made)),
    'points', public.cafe_balance(v_uid::text),
    'memberCount', (select count(*) from public.profiles),
    'board', coalesce((select jsonb_agg(public.cafe_view_request(r, v_uid, v_chair) order by r.created_at desc)
                         from public.requests r
                        where r.status = 'open' and r.requester_id <> v_uid), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(public.cafe_view_request(r, v_uid, v_chair) order by r.created_at desc)
                        from public.requests r where r.requester_id = v_uid), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(public.cafe_view_request(r, v_uid, v_chair) order by r.created_at desc)
                         from public.requests r where r.solver_id = v_uid), '[]'::jsonb),
    'disputes', case when v_chair then
      coalesce((select jsonb_agg(public.cafe_view_request(r, v_uid, true) order by r.created_at desc)
                  from public.requests r where r.status = 'disputed'), '[]'::jsonb)
      else '[]'::jsonb end,
    'invites', case when v_chair then
      coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'role', i.role,
                                                    'usedBy', i.used_by,
                                                    'createdBy', i.created_by,
                                                    'createdAt', public.cafe_ms(i.created_at))
                                  order by i.created_at desc)
                  from public.invites i where i.created_by is not null), '[]'::jsonb)
      else '[]'::jsonb end,
    'meetings', case when v_chair then
      coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'requestId', m.request_id,
                                                    'requesterId', m.requester_id, 'solverId', m.solver_id,
                                                    'at', public.cafe_ms(m.at)) order by m.at)
                  from public.meetings m), '[]'::jsonb)
      else
      coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'requestId', m.request_id,
                                                    'at', public.cafe_ms(m.at)) order by m.at)
                  from public.meetings m
                 where m.requester_id = v_uid or m.solver_id = v_uid), '[]'::jsonb) end,
    'ledger', coalesce((select jsonb_agg(jsonb_build_object(
                          'reason', l.reason, 'amount', l.amount, 'at', public.cafe_ms(l.at),
                          'to', case when l.to_account = v_uid::text then v_uid::text else 'other' end,
                          'from', case when l.from_account = v_uid::text then v_uid::text else 'other' end)
                        order by l.at desc, l.id desc)
                  from (select * from public.ledger l2
                         where l2.from_account = v_uid::text or l2.to_account = v_uid::text
                         order by l2.at desc, l2.id desc limit 30) l), '[]'::jsonb)
  );
end $$;

-- ============================================================
-- 10) أدوات التجربة (تبويب «الإدارة»)
-- ============================================================
create or replace function public.cafe_advance_days(p_days int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  update public.cafe_clock set offset_interval = offset_interval + make_interval(days => p_days) where id;
  perform public.cafe_tick();
end $$;

create or replace function public.cafe_reset_all() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_cfg public.cafe_config; v_p public.profiles; v_at timestamptz := public.cafe_now();
begin
  if auth.uid() is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  select * into v_cfg from public.cafe_config;
  delete from public.request_events where true;
  delete from public.meetings where true;
  delete from public.ledger where true;
  delete from public.requests where true;
  delete from public.invites where code <> 'FOUNDER';
  update public.invites set used_by = null, created_by = null where code = 'FOUNDER';
  update public.profiles set solved = 0, rejections_made = 0, accepts_made = 0 where id is not null;
  update public.cafe_clock set offset_interval = interval '0' where id;
  -- كل عضو موجود يبدأ من جديد بنقاطه الابتدائية (الحسابات نفسها تبقى)
  for v_p in select * from public.profiles loop
    perform public.cafe_transfer('mint', v_p.id::text, v_cfg.initial_points, 'grant', null, v_at);
  end loop;
end $$;

-- ============================================================
-- 11) صلاحيات التنفيذ: لا شيء للعامة، وما تحتاجه الواجهة فقط
-- ============================================================
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'cafe\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function public.cafe_invite_status(text) to anon, authenticated;
grant execute on function public.cafe_is_chair() to authenticated;
grant execute on function public.cafe_register(text, text) to authenticated;
grant execute on function public.cafe_create_invite() to authenticated;
grant execute on function public.cafe_view() to authenticated;
grant execute on function public.cafe_post_request(text, int) to authenticated;
grant execute on function public.cafe_cancel_request(uuid) to authenticated;
grant execute on function public.cafe_claim_request(uuid) to authenticated;
grant execute on function public.cafe_release_claim(uuid) to authenticated;
grant execute on function public.cafe_deliver_answer(uuid, text) to authenticated;
grant execute on function public.cafe_accept_answer(uuid) to authenticated;
grant execute on function public.cafe_reject_answer(uuid, text) to authenticated;
grant execute on function public.cafe_accept_rejection(uuid) to authenticated;
grant execute on function public.cafe_object_rejection(uuid, text) to authenticated;
grant execute on function public.cafe_report_wrong(uuid, text) to authenticated;
grant execute on function public.cafe_schedule_meeting(uuid, bigint) to authenticated;
grant execute on function public.cafe_rule_dispute(uuid, text, int) to authenticated;
grant execute on function public.cafe_advance_days(int) to authenticated;
grant execute on function public.cafe_reset_all() to authenticated;

-- ============================================================
-- 12) إحصاء عام (يُستدعى قبل تسجيل الدخول لعرض تلميح أول حساب)
-- ============================================================
create or replace function public.cafe_public_stats() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('members', (select count(*) from public.profiles));
$$;

revoke all on function public.cafe_public_stats() from public, anon, authenticated;
grant execute on function public.cafe_public_stats() to anon, authenticated;
