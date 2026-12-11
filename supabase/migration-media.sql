-- ============================================================
-- مقهى المعلومات — صور وفويس مع الطلب
-- ============================================================
-- الفكرة: نص المعلومات مش دايمًا كلام. ساعات هو سكرين شوت أو تسجيل صوتي.
-- فصاحب الطلب يقدر يرفع مع الطلب:
--   * لحد 3 صور (JPEG بعد الضغط على الموبايل)
--   * تسجيل صوتي واحد لحد دقيقة
--
-- التخزين: Supabase Storage، مخزن خاص (private) اسمه request-media.
-- الخطة المجانية 1 جيجا، فالحدود هنا هي اللي بتحافظ عليها:
--   * الصورة بتتضغط في المتصفح قبل الرفع (أقصى بُعد 1280 بكسل، جودة 0.7)
--   * أقصى حجم للملف 3 ميجا، وأقصى 3 صور + فويس واحد لكل طلب
--   * الملفات بتتقري بلينكات موقّعة مؤقتة (10 دقايق)، مش لينكات دايمة
--
-- الخصوصية: نفس قاعدة الطلب نفسه — صاحب الطلب والمجيب ورئيس المجلس بس.
-- المجلد بيبدأ بمعرّف العضو (uid/request-id/...)، والقاعدة بتمنع أي حد
-- يرفع في مجلد غيره.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

-- ---------- 1) المخزن ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('request-media', 'request-media', false, 3145728,
        array['image/jpeg','image/png','image/webp','audio/webm','audio/mp4','audio/ogg','audio/mpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------- 2) جدول وسائط الطلب ----------
create table if not exists public.request_media (
  id bigserial primary key,
  request_id uuid not null references public.requests(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('image','voice')),
  path text not null unique,
  mime text not null,
  bytes int not null check (bytes > 0 and bytes <= 3145728),
  duration_ms int,
  created_at timestamptz not null default now()
);
create index if not exists request_media_request_idx on public.request_media (request_id);
alter table public.request_media enable row level security;

-- ---------- 3) سياسات التخزين ----------
drop policy if exists "media insert own" on storage.objects;
create policy "media insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-media'
              and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media read parties" on storage.objects;
create policy "media read parties" on storage.objects for select to authenticated
  using (bucket_id = 'request-media' and exists (
    select 1 from public.request_media m
     where m.path = storage.objects.name
       and public.cafe_can_see_request(m.request_id)));

drop policy if exists "media delete own" on storage.objects;
create policy "media delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'request-media'
         and (storage.foldername(name))[1] = auth.uid()::text);


-- ---------- 3ب) دالة مساعدة: هل العضو ده من أطراف الطلب؟ ----------
-- security definer عشان تتخطى RLS جوه السياسات نفسها (من غير تكرار لا نهائي)
create or replace function public.cafe_can_see_request(p_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.requests r
     where r.id = p_id
       and (r.requester_id = auth.uid() or r.solver_id = auth.uid() or public.cafe_is_chair()));
$$;
revoke all on function public.cafe_can_see_request(uuid) from public, anon;
-- صلاحية قراءة الجدول للمسجّلين: السياسة بتحدد الصفوف، والـgrant بيدي الحق الأساسي
grant select on public.request_media to authenticated;
grant execute on function public.cafe_can_see_request(uuid) to authenticated;

-- صفوف المرفقات نفسها: أطراف الطلب بس
drop policy if exists "media rows parties" on public.request_media;
create policy "media rows parties" on public.request_media for select to authenticated
  using (public.cafe_can_see_request(request_id));

-- ---------- 4) ربط الملف بالطلب ----------
create or replace function public.cafe_add_media(
  p_request_id uuid, p_kind text, p_path text, p_mime text, p_bytes int, p_duration_ms int default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_r public.requests;
  v_n int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if p_kind not in ('image','voice') then perform public.cafe_fail('BAD_KIND', 'نوع الملف غير معروف.'); end if;
  select * into v_r from public.requests where id = p_request_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'الملفات دي لصاحب الطلب بس.'); end if;
  if v_r.status not in ('open','claimed','delivered') then
    perform public.cafe_fail('BAD_STATE', 'الوقت فات: الملفات تتضاف قبل ما الطلب يخلص.');
  end if;
  -- المسار لازم يبدأ بمجلد صاحب الجلسة، وإلا حد يكتب على ملفات غيره
  if p_path not like v_uid::text || '/%' then perform public.cafe_fail('BAD_PATH', 'مسار الملف غير صالح.'); end if;
  if p_bytes is null or p_bytes <= 0 or p_bytes > 3145728 then perform public.cafe_fail('BAD_SIZE', 'حجم الملف كبير. أقصى حد 3 ميجا.'); end if;

  select count(*) into v_n from public.request_media where request_id = p_request_id and kind = p_kind;
  if p_kind = 'image' and v_n >= 3 then perform public.cafe_fail('TOO_MANY', 'أقصى عدد صور للطلب 3.'); end if;
  if p_kind = 'voice' and v_n >= 1 then perform public.cafe_fail('TOO_MANY', 'فيه تسجيل صوتي واحد بس لكل طلب.'); end if;
  if p_kind = 'voice' and coalesce(p_duration_ms, 0) > 62000 then perform public.cafe_fail('TOO_LONG', 'التسجيل أقصاه دقيقة.'); end if;

  insert into public.request_media (request_id, uploader_id, kind, path, mime, bytes, duration_ms)
  values (p_request_id, v_uid, p_kind, p_path, p_mime, p_bytes, p_duration_ms)
  on conflict (path) do nothing;

  return jsonb_build_object('ok', true);
end $$;

-- ---------- 5) قراءة وسائط طلب ----------
-- ترجّع المسارات بس؛ اللينك الموقّع بيتولد من المتصفح للمسار المسموح.
create or replace function public.cafe_request_media(p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_r public.requests;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_r from public.requests where id = p_request_id;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if not (v_r.requester_id = v_uid or v_r.solver_id = v_uid or public.cafe_is_chair()) then
    perform public.cafe_fail('FORBIDDEN', 'مش من حقك تشوف ملفات الطلب ده.');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', m.id, 'kind', m.kind, 'path', m.path, 'mime', m.mime,
             'bytes', m.bytes, 'durationMs', m.duration_ms,
             'at', public.cafe_ms(m.created_at)) order by m.id)
      from public.request_media m where m.request_id = p_request_id), '[]'::jsonb);
end $$;

-- ---------- 6) الصلاحيات ----------
revoke all on function public.cafe_add_media(uuid, text, text, text, int, int) from public, anon, authenticated;
revoke all on function public.cafe_request_media(uuid) from public, anon, authenticated;
grant execute on function public.cafe_add_media(uuid, text, text, text, int, int) to authenticated;
grant execute on function public.cafe_request_media(uuid) to authenticated;
