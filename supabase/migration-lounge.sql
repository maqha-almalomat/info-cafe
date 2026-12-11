-- ============================================================
-- مقهى المعلومات — الدردشة العامة (المرحلة 3)
-- لأعضاء المقهى فقط: لازم ملف عضو كامل (بعد كود الدعوة). أي بريد مسجّل بلا ملف
-- لا يقرأ ولا يكتب هنا. الأسماء المستعارة فقط، والاسم الحقيقي لا يمر من أي دالة.
-- القواعد: ٣٠٠ حرف للرسالة، ٣ ثواني بين الرسالة والتانية، ١٢ رسالة في ٥ دقائق كحد أقصى.
-- كل الأرقام في cafe_config (تُغيَّر من هنا بلا كود). رئيس المجلس يقدر يحذف أي رسالة.
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create table if not exists public.lounge_messages (
  id bigserial primary key,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  at timestamptz not null default now(),
  constraint lounge_messages_len check (char_length(body) between 1 and 400)
);
create index if not exists lounge_messages_id_idx on public.lounge_messages (id desc);

alter table public.cafe_config add column if not exists lounge_max_len int not null default 300;
alter table public.cafe_config add column if not exists lounge_rate_5min int not null default 12;
alter table public.cafe_config add column if not exists lounge_gap_seconds int not null default 3;
alter table public.cafe_config add column if not exists lounge_page_size int not null default 80;

alter table public.lounge_messages enable row level security;
revoke all on public.lounge_messages from anon, authenticated;
revoke all on sequence public.lounge_messages_id_seq from anon, authenticated;

-- شرط العضوية: ملف عضو كامل. تُستخدم في كل دالة هنا.
create or replace function public.cafe_require_member() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الدردشة العامة لأعضاء المقهى بس. اعمل حسابك بكود دعوة الأول.');
  end if;
  return v_uid;
end $$;

-- إرسال رسالة للمقهى
create or replace function public.cafe_lounge_send(p_text text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.cafe_require_member();
  v_cfg public.cafe_config;
  v_body text := btrim(coalesce(p_text, ''));
  v_at timestamptz := public.cafe_now();
  v_last timestamptz;
  v_recent int;
  v_m public.lounge_messages;
begin
  select * into v_cfg from public.cafe_config;

  if char_length(v_body) < 1 then perform public.cafe_fail('BAD_TEXT', 'اكتب رسالة الأول.'); end if;
  if char_length(v_body) > v_cfg.lounge_max_len then
    perform public.cafe_fail('BAD_TEXT', 'الرسالة أطول من ' || v_cfg.lounge_max_len || ' حرفًا.');
  end if;

  select max(m.at) into v_last from public.lounge_messages m where m.sender_id = v_uid;
  if v_last is not null and v_at - v_last < make_interval(secs => v_cfg.lounge_gap_seconds) then
    perform public.cafe_fail('RATE_LIMIT', 'استنى ' || v_cfg.lounge_gap_seconds || ' ثواني بين الرسالة والتانية.');
  end if;

  select count(*) into v_recent from public.lounge_messages m
   where m.sender_id = v_uid and m.at > v_at - interval '5 minutes';
  if v_recent >= v_cfg.lounge_rate_5min then
    perform public.cafe_fail('RATE_LIMIT', 'بعثت رسائل كتير في وقت قصير. استنى شوية.');
  end if;

  insert into public.lounge_messages (sender_id, body, at)
  values (v_uid, v_body, v_at) returning * into v_m;

  return jsonb_build_object('id', v_m.id, 'body', v_m.body, 'at', public.cafe_ms(v_m.at), 'mine', true);
end $$;

-- قراءة آخر رسائل المقهى (الأقدم الأول)
create or replace function public.cafe_lounge_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.cafe_require_member();
  v_cfg public.cafe_config;
  v_msgs jsonb;
begin
  select * into v_cfg from public.cafe_config;
  select coalesce(jsonb_agg(m2.row order by (m2.row->>'id')::bigint), '[]'::jsonb) into v_msgs
    from (select jsonb_build_object(
                   'id', m.id,
                   'body', m.body,
                   'at', public.cafe_ms(m.at),
                   'mine', m.sender_id = v_uid,
                   'pseudonym', public.cafe_pseudonym(m.sender_id),
                   'chair', (select p.role = 'chair' from public.profiles p where p.id = m.sender_id)
                 ) as row
            from public.lounge_messages m
           order by m.id desc
           limit v_cfg.lounge_page_size) m2;

  return jsonb_build_object('me', public.cafe_pseudonym(v_uid), 'messages', v_msgs);
end $$;

-- رئيس المجلس يحذف رسالة (تنظيم المقهى)
create or replace function public.cafe_lounge_delete(p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.cafe_require_member();
begin
  if not public.cafe_is_chair() then
    perform public.cafe_fail('NOT_CHAIR', 'حذف الرسائل لرئيس المجلس فقط.');
  end if;
  delete from public.lounge_messages where id = p_id;
end $$;

revoke all on function public.cafe_lounge_send(text)    from public, anon, authenticated;
revoke all on function public.cafe_lounge_list()        from public, anon, authenticated;
revoke all on function public.cafe_lounge_delete(bigint) from public, anon, authenticated;
grant execute on function public.cafe_lounge_send(text)    to authenticated;
grant execute on function public.cafe_lounge_list()        to authenticated;
grant execute on function public.cafe_lounge_delete(bigint) to authenticated;

select (select count(*) from public.lounge_messages) as messages,
       (select lounge_max_len from public.cafe_config) as max_len,
       (select lounge_gap_seconds from public.cafe_config) as gap;
