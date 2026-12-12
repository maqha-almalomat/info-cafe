-- ============================================================
-- مقهى المعلومات — الدردشات الخاصة اللي الأعضاء بيعملوها بنفسهم
-- (جروبات بنادي: أي عدد أعضاء، مفيش سقف، ومفيش انتهاء إلا لما حد يقفلها)
--
-- قواعد أحمد (٢٠٢٦-١٢-١٢):
-- 1) اللي بيتبعتله دعوة يقدر يرفضها، والرافض بيبان لصاحب الطلب من غير تفاصيل.
-- 2) رئيس المجلس (كمال) بيقرأ كل دردشة، والخاصة كمان — والأعضاء لازم يعرفوا ده
--    بصراحة (نور بتقولها في أول ما الدردشة تتفتح)، مش يفترضوا إنها خاصة عنه.
-- 3) مفيش سقف أعضاء ومفيش انتهاء: تقفلها الأعضاء أو المدير.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.private_chats (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles(id),
  constraint private_chats_title_len check (char_length(title) between 1 and 60)
);

-- عضوية الدردشة: invited / joined / refused. اللي عملها بيبدأ joined.
create table if not exists public.private_chat_members (
  chat_id uuid not null references public.private_chats(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited','joined','refused')),
  invited_by uuid references public.profiles(id),
  at timestamptz not null default now(),
  primary key (chat_id, profile_id)
);
create index if not exists private_chat_members_profile_idx on public.private_chat_members (profile_id, status);

create table if not exists public.private_chat_messages (
  id bigserial primary key,
  chat_id uuid not null references public.private_chats(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  at timestamptz not null default now(),
  constraint private_chat_messages_len check (char_length(body) between 1 and 600)
);
create index if not exists private_chat_messages_thread_idx on public.private_chat_messages (chat_id, id);

-- آخر رسالة قرأها كل عضو (لعدّاد «جديد»)
create table if not exists public.private_chat_reads (
  chat_id uuid not null references public.private_chats(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  last_read_id bigint not null default 0,
  at timestamptz not null default now(),
  primary key (chat_id, profile_id)
);

alter table public.private_chats         enable row level security;
alter table public.private_chat_members  enable row level security;
alter table public.private_chat_messages enable row level security;
alter table public.private_chat_reads    enable row level security;

-- كل حاجة عبر الدوال (security definer) — مفيش قراءة ولا كتابة مباشرة
revoke all on public.private_chats, public.private_chat_members, public.private_chat_messages,
              public.private_chat_reads from anon, authenticated;
revoke all on sequence public.private_chat_messages_id_seq from anon, authenticated;

-- عضو فعّال في الدردشة (قبل الدعوة أو بعدها)؟
create or replace function public.cafe_private_is_member(p_chat uuid, p_uid uuid, p_joined_only boolean default true)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.private_chat_members m
     where m.chat_id = p_chat and m.profile_id = p_uid
       and (not p_joined_only or m.status = 'joined')
  );
$$;

-- ============================================================
-- 1) إنشاء دردشة: عنوان + أعضاء بالمعرّفات
-- ============================================================
create or replace function public.cafe_private_create(p_title text, p_members uuid[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_ids uuid[];
  v_chat uuid;
  v_id uuid;
  v_added int := 0;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if char_length(v_title) < 1 then perform public.cafe_fail('BAD_TITLE', 'اكتب اسم للدردشة.'); end if;
  if char_length(v_title) > 60 then perform public.cafe_fail('BAD_TITLE', 'اسم الدردشة أطول من ٦٠ حرفًا.'); end if;
  -- من غير تكرار، ومن غير نفسه
  select array_agg(distinct x) into v_ids from unnest(coalesce(p_members, '{}'::uuid[])) as x where x <> v_uid;
  if v_ids is null or array_length(v_ids, 1) = 0 then
    perform public.cafe_fail('NO_MEMBERS', 'اختار عضو واحد على الأقل.');
  end if;

  insert into public.private_chats (title, created_by) values (v_title, v_uid) returning id into v_chat;
  insert into public.private_chat_members (chat_id, profile_id, status, invited_by)
    values (v_chat, v_uid, 'joined', v_uid);
  foreach v_id in array v_ids loop
    -- بس الأعضاء الحقيقيين
    if exists (select 1 from public.profiles p where p.id = v_id) then
      insert into public.private_chat_members (chat_id, profile_id, status, invited_by)
        values (v_chat, v_id, 'invited', v_uid)
        on conflict (chat_id, profile_id) do nothing;
      v_added := v_added + 1;
    end if;
  end loop;
  if v_added = 0 then
    delete from public.private_chats where id = v_chat;
    perform public.cafe_fail('NO_MEMBERS', 'مفيش عضو بالمعرّفات دي.');
  end if;
  return jsonb_build_object('id', v_chat, 'title', v_title, 'invited', v_added);
end $$;

-- ============================================================
-- 2) ردّ على دعوة: قبول أو رفض (الرفض بيوصل لصاحب الدعوة، من غير تفاصيل)
-- ============================================================
create or replace function public.cafe_private_reply(p_chat uuid, p_answer text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_m public.private_chat_members;
  v_ans text := lower(btrim(coalesce(p_answer, '')));
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if v_ans not in ('join','refuse') then perform public.cafe_fail('BAD_ANSWER', 'الرد لازم قبول أو رفض.'); end if;
  select * into v_m from public.private_chat_members where chat_id = p_chat and profile_id = v_uid;
  if not found then perform public.cafe_fail('NOT_INVITED', 'مفيش دعوة ليك في الدردشة دي.'); end if;
  if v_m.status = 'joined' and v_ans = 'join' then return jsonb_build_object('status','joined'); end if;
  update public.private_chat_members
     set status = case when v_ans = 'join' then 'joined' else 'refused' end, at = now()
   where chat_id = p_chat and profile_id = v_uid;
  return jsonb_build_object('status', case when v_ans = 'join' then 'joined' else 'refused' end);
end $$;

-- ============================================================
-- 3) رسالة في الدردشة (الأعضاء المقبولين بس)
-- ============================================================
create or replace function public.cafe_private_send(p_chat uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.cafe_config;
  v_body text := btrim(coalesce(p_text, ''));
  v_at timestamptz := public.cafe_now();
  v_ch public.private_chats;
  v_recent int;
  v_id bigint;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_ch from public.private_chats where id = p_chat;
  if not found then perform public.cafe_fail('NO_CHAT', 'الدردشة مش موجودة.'); end if;
  if v_ch.closed_at is not null then perform public.cafe_fail('CHAT_CLOSED', 'الدردشة دي مقفولة.'); end if;
  if not public.cafe_private_is_member(p_chat, v_uid, true) then
    perform public.cafe_fail('FORBIDDEN', 'الدردشة دي مش بتاعتك.');
  end if;
  if char_length(v_body) < 1 then perform public.cafe_fail('BAD_TEXT', 'اكتب رسالة الأول.'); end if;
  if char_length(v_body) > v_cfg.chat_max_len then
    perform public.cafe_fail('BAD_TEXT', 'الرسالة أطول من ' || v_cfg.chat_max_len || ' حرفًا.');
  end if;
  select count(*) into v_recent from public.private_chat_messages m
   where m.chat_id = p_chat and m.sender_id = v_uid and m.at > v_at - interval '10 minutes';
  if v_recent >= v_cfg.chat_rate_10min then
    perform public.cafe_fail('RATE_LIMIT', 'بعثت رسائل كتير في وقت قصير. استنى شوية.');
  end if;
  insert into public.private_chat_messages (chat_id, sender_id, body, at)
    values (p_chat, v_uid, v_body, v_at) returning id into v_id;
  insert into public.private_chat_reads (chat_id, profile_id, last_read_id, at)
    values (p_chat, v_uid, v_id, v_at)
    on conflict (chat_id, profile_id) do update set last_read_id = v_id, at = v_at;
  return jsonb_build_object('id', v_id, 'at', v_at);
end $$;

-- ============================================================
-- 4) قفل الدردشة: اللي عملها أو رئيس المجلس
-- ============================================================
create or replace function public.cafe_private_close(p_chat uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ch public.private_chats;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_ch from public.private_chats where id = p_chat;
  if not found then perform public.cafe_fail('NO_CHAT', 'الدردشة مش موجودة.'); end if;
  if v_ch.created_by <> v_uid and not public.cafe_is_chair() then
    perform public.cafe_fail('FORBIDDEN', 'اللي عمل الدردشة أو المدير بس يقفلها.');
  end if;
  update public.private_chats set closed_at = coalesce(closed_at, now()), closed_by = v_uid where id = p_chat;
  return jsonb_build_object('closed', true);
end $$;

-- ============================================================
-- 5) القراءة: دردشاتي + الدعوات + الرسائل. رئيس المجلس بيشوف كل الدردشات.
-- ============================================================
create or replace function public.cafe_private_view()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_chair boolean := public.cafe_is_chair();
  v_chats jsonb;
  v_invites int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;

  select coalesce(jsonb_agg(x order by x->>'lastAt' desc nulls last), '[]'::jsonb) into v_chats from (
    select jsonb_build_object(
      'id', c.id,
      'title', c.title,
      'closed', c.closed_at is not null,
      'creatorAlias', public.cafe_pseudonym(c.created_by),
      'mine', c.created_by = v_uid,
      'members', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'alias', public.cafe_pseudonym(m.profile_id),
          'status', m.status,
          'me', m.profile_id = v_uid
        ) order by m.at), '[]'::jsonb)
        from public.private_chat_members m where m.chat_id = c.id
      ),
      'lastAt', (select max(mm.at) from public.private_chat_messages mm where mm.chat_id = c.id),
      'unread', (
        select count(*) from public.private_chat_messages mm
         where mm.chat_id = c.id and mm.sender_id <> v_uid
           and mm.id > coalesce((select r.last_read_id from public.private_chat_reads r
                                  where r.chat_id = c.id and r.profile_id = v_uid), 0)
      ),
      'messages', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', mm.id, 'alias', public.cafe_pseudonym(mm.sender_id),
          'body', mm.body, 'at', mm.at, 'mine', mm.sender_id = v_uid
        ) order by mm.id), '[]'::jsonb)
        from public.private_chat_messages mm where mm.chat_id = c.id
      )
    ) as x
    from public.private_chats c
    where v_chair
       or public.cafe_private_is_member(c.id, v_uid, false)   -- الدعوات كمان، عشان تبان
  ) s;

  select count(*) into v_invites from public.private_chat_members m
   where m.profile_id = v_uid and m.status = 'invited'
     and exists (select 1 from public.private_chats c where c.id = m.chat_id and c.closed_at is null);

  return jsonb_build_object('chats', v_chats, 'invites', v_invites, 'chair', v_chair);
end $$;

-- ============================================================
-- 6) أعضاء المقهى للاختيار (الاسم المستعار بس — الاسم الحقيقي لا يمر من هنا)
-- ============================================================
create or replace function public.cafe_members_list()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'alias', public.cafe_pseudonym(p.id)) order by p.created_at), '[]'::jsonb)
    into v_out
    from public.profiles p where p.id <> v_uid;
  return v_out;
end $$;

-- تعليم الدردشة كمقروءة (لعدّاد «جديد»)
create or replace function public.cafe_private_read(p_chat uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_max bigint;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(max(id), 0) into v_max from public.private_chat_messages where chat_id = p_chat;
  insert into public.private_chat_reads (chat_id, profile_id, last_read_id, at)
    values (p_chat, v_uid, v_max, now())
    on conflict (chat_id, profile_id) do update set last_read_id = greatest(public.private_chat_reads.last_read_id, v_max), at = now();
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.cafe_private_create(text, uuid[]) to authenticated;
grant execute on function public.cafe_private_reply(uuid, text) to authenticated;
grant execute on function public.cafe_private_send(uuid, text) to authenticated;
grant execute on function public.cafe_private_close(uuid) to authenticated;
grant execute on function public.cafe_private_view() to authenticated;
grant execute on function public.cafe_members_list() to authenticated;
grant execute on function public.cafe_private_read(uuid) to authenticated;
