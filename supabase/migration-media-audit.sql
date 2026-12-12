-- ============================================================
-- مقهى المعلومات — فحص يومي لمرفقات المخزن
-- ============================================================
-- بيقارن اللي في الـbucket (storage.objects) بالصفوف اللي بتشاور عليه
-- (public.request_media)، ويطلع:
--   missing_files : صفوف في الداتابيز مالهاش ملف في المخزن (رابط مكسور للعضو)
--   orphan_files  : ملفات في المخزن مالهاش صف (مساحة مهدورة / ملف اتحذف صفه)
-- بيرجع ok = false لو فيه أي فرق. للرئيس بس.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

create or replace function public.cafe_media_audit()
returns jsonb
language plpgsql stable security definer set search_path = public, storage, pg_temp as $$
declare
  v_objects int;
  v_rows int;
  v_missing jsonb;
  v_orphans jsonb;
begin
  if not public.cafe_is_chair() then
    perform public.cafe_fail('NOT_CHAIR', 'فحص المرفقات لرئيس المجلس فقط.');
  end if;

  select count(*) into v_objects from storage.objects where bucket_id = 'request-media';
  select count(*) into v_rows from public.request_media;

  select coalesce(jsonb_agg(m.path order by m.path), '[]'::jsonb) into v_missing
    from public.request_media m
   where not exists (
     select 1 from storage.objects o
      where o.bucket_id = 'request-media' and o.name = m.path);

  select coalesce(jsonb_agg(o.name order by o.name), '[]'::jsonb) into v_orphans
    from storage.objects o
   where o.bucket_id = 'request-media'
     and not exists (select 1 from public.request_media m where m.path = o.name);

  return jsonb_build_object(
    'checked_at', now(),
    'objects', v_objects,
    'rows', v_rows,
    'missing_files', v_missing,
    'orphan_files', v_orphans,
    'ok', (jsonb_array_length(v_missing) = 0 and jsonb_array_length(v_orphans) = 0));
end $$;

revoke all on function public.cafe_media_audit() from public, anon;
grant execute on function public.cafe_media_audit() to authenticated;

-- نفس الفحص من غير صلاحيات الرئيس، للاستخدام في مهمة مجدولة (pg_cron) لو اتحطت.
-- بترجع نفس الشكل من غير ما ترمي خطأ.
create or replace function public.cafe_media_audit_raw()
returns jsonb
language sql stable security definer set search_path = public, storage, pg_temp as $$
  select jsonb_build_object(
    'checked_at', now(),
    'objects', (select count(*) from storage.objects where bucket_id = 'request-media'),
    'rows', (select count(*) from public.request_media),
    'missing_files', (select coalesce(jsonb_agg(m.path order by m.path), '[]'::jsonb) from public.request_media m
                        where not exists (select 1 from storage.objects o where o.bucket_id = 'request-media' and o.name = m.path)),
    'orphan_files', (select coalesce(jsonb_agg(o.name order by o.name), '[]'::jsonb) from storage.objects o
                       where o.bucket_id = 'request-media'
                         and not exists (select 1 from public.request_media m where m.path = o.name)))
  ) || jsonb_build_object('ok',
    (select count(*) from public.request_media m
      where not exists (select 1 from storage.objects o where o.bucket_id = 'request-media' and o.name = m.path)) = 0
    and (select count(*) from storage.objects o where o.bucket_id = 'request-media'
          and not exists (select 1 from public.request_media m where m.path = o.name)) = 0);
$$;
revoke all on function public.cafe_media_audit_raw() from public, anon, authenticated;
