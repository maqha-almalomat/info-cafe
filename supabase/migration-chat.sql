-- ============================================================
-- مقهى المعلومات — الدردشة الخاصة لكل طلب (المرحلة 1)
-- دردشة بين صاحب الطلب ومقدّم الإجابة، تُفتح من النادل، بالأسماء المستعارة فقط.
-- الاسم الحقيقي لا يمر من أي دالة هنا؛ رئيس المجلس يرى الهويات كما كان (من cafe_view).
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.request_messages (
  id bigserial primary key,
  request_id uuid not null references public.requests(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  at timestamptz not null default now(),
  constraint request_messages_len check (char_length(body) between 1 and 600)
);
create index if not exists request_messages_thread_idx on public.request_messages (request_id, id);

-- آخر رسالة قرأها كل طرف في كل طلب (لعدّاد «جديد»)
create table if not exists public.request_chat_reads (
  request_id uuid not null references public.requests(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  last_read_id bigint not null default 0,
  at timestamptz not null default now(),
  primary key (request_id, profile_id)
);

-- حدود الدردشة: تُغيَّر من هنا بلا كود
alter table public.cafe_config add column if not exists chat_max_len int not null default 400;
alter table public.cafe_config add column if not exists chat_rate_10min int not null default 20;
alter table public.cafe_config add column if not exists chat_thread_cap int not null default 300;

alter table public.request_messages  enable row level security;
alter table public.request_chat_reads enable row level security;
-- لا قراءة ولا كتابة مباشرة: كل شيء عبر الدوال (security definer)
revoke all on public.request_messages, public.request_chat_reads from anon, authenticated;
revoke all on sequence public.request_messages_id_seq from anon, authenticated;

-- الاسم المستعار فقط، أبدًا الاسم الحقيقي
create or replace function public.cafe_pseudonym(p_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p.pseudonym, p.name) from public.profiles p where p.id = p_id;
$$;

-- هل الدردشة مفتوحة على هذا الطلب؟
create or replace function public.cafe_chat_open(p_r public.requests) returns boolean
language sql immutable as $$
  select p_r.solver_id is not null and p_r.status in ('claimed','delivered','rejected','disputed','accepted');
$$;

-- إرسال رسالة
create or replace function public.cafe_chat_send(p_id uuid, p_text text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_r public.requests;
  v_cfg public.cafe_config;
  v_body text := btrim(coalesce(p_text, ''));
  v_at timestamptz := public.cafe_now();
  v_recent int;
  v_total int;
  v_m public.request_messages;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_r from public.requests where id = p_id;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid and v_r.solver_id is distinct from v_uid then
    perform public.cafe_fail('FORBIDDEN', 'الدردشة دي بين صاحب الطلب ومقدّم الإجابة بس.');
  end if;
  if not public.cafe_chat_open(v_r) then
    perform public.cafe_fail('CHAT_CLOSED', 'الدردشة مقفولة على الطلب ده.');
  end if;
  if char_length(v_body) < 1 then perform public.cafe_fail('BAD_TEXT', 'اكتب رسالة الأول.'); end if;
  if char_length(v_body) > v_cfg.chat_max_len then
    perform public.cafe_fail('BAD_TEXT', 'الرسالة أطول من ' || v_cfg.chat_max_len || ' حرفًا.');
  end if;
  select count(*) into v_recent from public.request_messages m
   where m.request_id = p_id and m.sender_id = v_uid and m.at > v_at - interval '10 minutes';
  if v_recent >= v_cfg.chat_rate_10min then
    perform public.cafe_fail('RATE_LIMIT', 'بعثت رسائل كتير في وقت قصير. استنى شوية وجرّب تاني.');
  end if;
  select count(*) into v_total from public.request_messages where request_id = p_id;
  if v_total >= v_cfg.chat_thread_cap then
    perform public.cafe_fail('CHAT_FULL', 'الدردشة على الطلب ده وصلت حدها الأقصى.');
  end if;

  insert into public.request_messages (request_id, sender_id, body, at)
  values (p_id, v_uid, v_body, v_at) returning * into v_m;

  -- كاتب الرسالة قرأها بالفعل
  insert into public.request_chat_reads (request_id, profile_id, last_read_id, at)
  values (p_id, v_uid, v_m.id, v_at)
  on conflict (request_id, profile_id) do update set last_read_id = excluded.last_read_id, at = excluded.at;

  return jsonb_build_object('id', v_m.id, 'body', v_m.body, 'at', public.cafe_ms(v_m.at), 'mine', true);
end $$;

-- قراءة الرسائل (وتسجيل أنها قُرئت). صاحب الطلب أو المجيب أو رئيس المجلس.
create or replace function public.cafe_chat_list(p_id uuid, p_after bigint default 0) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_r public.requests;
  v_chair boolean;
  v_is_party boolean;
  v_msgs jsonb;
  v_max bigint;
  v_other uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_id;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  v_chair := public.cafe_is_chair();
  v_is_party := (v_r.requester_id = v_uid or v_r.solver_id = v_uid);
  if not v_is_party and not v_chair then
    perform public.cafe_fail('FORBIDDEN', 'الدردشة دي مش لك.');
  end if;
  v_other := case when v_r.requester_id = v_uid then v_r.solver_id else v_r.requester_id end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id,
           'body', m.body,
           'at', public.cafe_ms(m.at),
           'mine', m.sender_id = v_uid,
           'pseudonym', public.cafe_pseudonym(m.sender_id)
         ) order by m.id), '[]'::jsonb),
         max(m.id)
    into v_msgs, v_max
    from public.request_messages m
   where m.request_id = p_id and m.id > coalesce(p_after, 0);

  if v_is_party then
    insert into public.request_chat_reads (request_id, profile_id, last_read_id, at)
    values (p_id, v_uid, coalesce(v_max, 0), public.cafe_now())
    on conflict (request_id, profile_id) do update
      set last_read_id = greatest(public.request_chat_reads.last_read_id, excluded.last_read_id),
          at = excluded.at;
  end if;

  return jsonb_build_object(
    'requestId', p_id,
    'status', v_r.status,
    'open', public.cafe_chat_open(v_r),
    'chairView', v_chair and not v_is_party,
    'me', public.cafe_pseudonym(v_uid),
    'other', case when v_other is null then null else public.cafe_pseudonym(v_other) end,
    'count', (select count(*) from public.request_messages m where m.request_id = p_id),
    'messages', v_msgs
  );
end $$;

-- ملخص لكل محادثاتي: من آخر رسالة، وكم رسالة جديدة لم أقرأها
create or replace function public.cafe_chat_summary() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_threads jsonb;
  v_unread int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;

  select coalesce(jsonb_agg(t order by (t->>'lastAt')::bigint desc nulls last, (t->>'requestId')), '[]'::jsonb),
         coalesce(sum((t->>'unread')::int), 0)
    into v_threads, v_unread
    from (
      select jsonb_build_object(
        'requestId', r.id,
        'status', r.status,
        'open', public.cafe_chat_open(r),
        'mine', r.requester_id = v_uid,
        'text', left(r.text, 90),
        'other', public.cafe_pseudonym(case when r.requester_id = v_uid then r.solver_id else r.requester_id end),
        'lastBody', lm.body,
        'lastAt', public.cafe_ms(lm.at),
        'lastMine', lm.sender_id = v_uid,
        'count', (select count(*) from public.request_messages m3 where m3.request_id = r.id),
        'unread', (select count(*) from public.request_messages m2
                    where m2.request_id = r.id and m2.sender_id <> v_uid
                      and m2.id > coalesce((select x.last_read_id from public.request_chat_reads x
                                             where x.request_id = r.id and x.profile_id = v_uid), 0))
      ) t
      from public.requests r
      left join lateral (select * from public.request_messages m
                          where m.request_id = r.id order by m.id desc limit 1) lm on true
      where (r.requester_id = v_uid or r.solver_id = v_uid)
        and r.solver_id is not null
        and r.status not in ('cancelled','final','resolved')
    ) s;

  return jsonb_build_object('unread', v_unread, 'threads', v_threads);
end $$;

revoke all on function public.cafe_chat_send(uuid, text)      from public, anon, authenticated;
revoke all on function public.cafe_chat_list(uuid, bigint)    from public, anon, authenticated;
revoke all on function public.cafe_chat_summary()             from public, anon, authenticated;
grant execute on function public.cafe_chat_send(uuid, text)   to authenticated;
grant execute on function public.cafe_chat_list(uuid, bigint) to authenticated;
grant execute on function public.cafe_chat_summary()          to authenticated;

select (select count(*) from public.request_messages) as messages,
       (select chat_max_len from public.cafe_config) as max_len,
       (select chat_rate_10min from public.cafe_config) as rate;
