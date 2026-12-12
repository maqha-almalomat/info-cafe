-- ============================================================
-- مقهى المعلومات — أمان (٢): حد المرفقات لكل عضو + مسح الدوال الإدارية القديمة
-- ============================================================
-- 1) كل عضو عنده حد أقصى للمرفقات (20 ملف أو 50 ميجا) — الرسالة عربية وواضحة.
--    الفحص في مكانين: عند ربط الملف بالطلب (cafe_add_media) وعند الرفع نفسه (storage policy).
-- 2) مسح cafe_advance_days و cafe_reset_all (أدوات تجربة مش محتاجينها في الإنتاج).
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

-- ---------- 1) حد المرفقات ----------
alter table public.cafe_config add column if not exists max_media_files int not null default 20;
alter table public.cafe_config add column if not exists max_media_bytes bigint not null default 52428800;   -- 50 ميجا

create or replace function public.cafe_media_usage(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'files', (select count(*) from storage.objects o
               where o.bucket_id = 'request-media'
                 and (storage.foldername(o.name))[1] = p_uid::text),
    'bytes', (select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0) from storage.objects o
               where o.bucket_id = 'request-media'
                 and (storage.foldername(o.name))[1] = p_uid::text));
$$;
revoke all on function public.cafe_media_usage(uuid) from public, anon, authenticated;

-- الرفع نفسه بيتقفل لو العضو وصل الحد
drop policy if exists "media insert own" on storage.objects;
create policy "media insert own" on storage.objects for insert to authenticated
with check (
  bucket_id = 'request-media'
  and (storage.foldername(name))[1] = auth.uid()::text
  and (public.cafe_media_usage(auth.uid())->>'files')::int
      < (select max_media_files from public.cafe_config)
  and (public.cafe_media_usage(auth.uid())->>'bytes')::bigint
      + coalesce((metadata->>'size')::bigint, 0)
      <= (select max_media_bytes from public.cafe_config)
);

create or replace function public.cafe_add_media(
  p_request_id uuid, p_kind text, p_path text, p_mime text, p_bytes int, p_duration_ms int default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_r public.requests;
  v_n int;
  v_cfg public.cafe_config;
  v_use jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if p_kind not in ('image','voice') then perform public.cafe_fail('BAD_KIND', 'نوع الملف غير معروف.'); end if;
  select * into v_r from public.requests where id = p_request_id for update;
  if not found then perform public.cafe_fail('NO_REQUEST', 'الطلب غير موجود.'); end if;
  if v_r.requester_id <> v_uid then perform public.cafe_fail('FORBIDDEN', 'الملفات دي لصاحب الطلب بس.'); end if;
  if v_r.status not in ('open','claimed','delivered') then
    perform public.cafe_fail('BAD_STATE', 'الوقت فات: الملفات تتضاف قبل ما الطلب يخلص.');
  end if;
  if p_path not like v_uid::text || '/%' then perform public.cafe_fail('BAD_PATH', 'مسار الملف غير صالح.'); end if;
  if p_bytes is null or p_bytes <= 0 or p_bytes > 3145728 then perform public.cafe_fail('BAD_SIZE', 'حجم الملف كبير. أقصى حد 3 ميجا.'); end if;

  -- حد العضو الكلي
  select * into v_cfg from public.cafe_config;
  v_use := public.cafe_media_usage(v_uid);
  if (v_use->>'files')::int >= coalesce(v_cfg.max_media_files, 20)
     or (v_use->>'bytes')::bigint + p_bytes > coalesce(v_cfg.max_media_bytes, 52428800) then
    perform public.cafe_fail('MEDIA_QUOTA',
      format('وصلت للحد الأقصى للمرفقات (%s ملف أو %s ميجا). امسح مرفقات قديمة الأول.',
             coalesce(v_cfg.max_media_files, 20), (coalesce(v_cfg.max_media_bytes, 52428800) / 1048576)::int));
  end if;

  select count(*) into v_n from public.request_media where request_id = p_request_id and kind = p_kind;
  if p_kind = 'image' and v_n >= 3 then perform public.cafe_fail('TOO_MANY', 'أقصى عدد صور للطلب 3.'); end if;
  if p_kind = 'voice' and v_n >= 1 then perform public.cafe_fail('TOO_MANY', 'فيه تسجيل صوتي واحد بس لكل طلب.'); end if;
  if p_kind = 'voice' and coalesce(p_duration_ms, 0) > 62000 then perform public.cafe_fail('TOO_LONG', 'التسجيل أقصاه دقيقة.'); end if;

  insert into public.request_media (request_id, uploader_id, kind, path, mime, bytes, duration_ms)
  values (p_request_id, v_uid, p_kind, p_path, p_mime, p_bytes, p_duration_ms)
  on conflict (path) do nothing;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cafe_add_media(uuid, text, text, text, int, int) from public, anon, authenticated;
grant execute on function public.cafe_add_media(uuid, text, text, text, int, int) to authenticated;

-- ---------- 2) مسح الدوال الإدارية القديمة ----------
drop function if exists public.cafe_advance_days(int);
drop function if exists public.cafe_reset_all();

-- للتحقق بعد التنفيذ:
--   select (select max_media_files from public.cafe_config) as files,
--          (select max_media_bytes from public.cafe_config) as bytes,
--          (select count(*) from pg_proc where proname in ('cafe_advance_days','cafe_reset_all')) as old_fns;
