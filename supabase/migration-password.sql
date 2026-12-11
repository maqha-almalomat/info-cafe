-- ============================================================
-- مقهى المعلومات — كلمة المرور من غير إيميل
-- ============================================================
-- المشكلة: الإيميل في الخطة المجانية محدود، وأغلب الأعضاء مش بيوصلهم
-- لينك تأكيد ولا لينك استعادة. فالحل هنا إن كلمة المرور تتبدّل من غير
-- أي إيميل خالص:
--
--   1) العضو بنفسه: يكتب كلمته الحالية والجديدة (cafe_change_own_password).
--      التحقق من كلمة المرور الحالية بيحصل داخل قاعدة البيانات بنفس دالة
--      التشفير اللي الخادم بيستخدمها، فمفيش إيميل ولا لينك.
--   2) رئيس المجلس: يعمل كلمة مرور جديدة لأي عضو (cafe_reset_member_password)،
--      وتظهر له مرة واحدة بس عشان يبعتها للعضو بنفسه.
--
-- الأمان: الدالتين security definer، وما بيتنفذوش غير لصاحب الجلسة أو
-- رئيس المجلس. كلمة المرور الجديدة ما تتخزّنش في أي مكان كنص، بتتخزن
-- مشفّرة زي أي كلمة مرور تانية.
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

-- ---------- 1) العضو يغيّر كلمته بنفسه ----------
create or replace function public.cafe_change_own_password(p_current text, p_new text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if char_length(coalesce(p_new, '')) < 6 then
    perform public.cafe_fail('BAD_PASSWORD', 'كلمة المرور الجديدة 6 أحرف على الأقل.');
  end if;
  select u.encrypted_password into v_hash from auth.users u where u.id = v_uid;
  if v_hash is null or v_hash <> extensions.crypt(coalesce(p_current, ''), v_hash) then
    perform public.cafe_fail('WRONG_PASSWORD', 'كلمة المرور الحالية غلط.');
  end if;
  if extensions.crypt(coalesce(p_new, ''), v_hash) = v_hash then
    perform public.cafe_fail('SAME_PASSWORD', 'كلمة المرور الجديدة لازم تكون مختلفة عن القديمة.');
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')), updated_at = now() where id = v_uid;
end $$;

-- ---------- 2) رئيس المجلس يعمل كلمة مرور جديدة لأي عضو ----------
create or replace function public.cafe_reset_member_password(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_p public.profiles;
  v_pw text := '';
  v_i int;
  -- حروف وأرقام من غير المتشابهة (مفيش O/0 ولا l/1) عشان تنكتب على ورق أو واتساب
  v_alpha constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  select * into v_p from public.profiles p where p.id = p_id;
  if not found then perform public.cafe_fail('NO_USER', 'العضو غير موجود.'); end if;

  for v_i in 1..10 loop
    v_pw := v_pw || substr(v_alpha, 1 + floor(random() * char_length(v_alpha))::int, 1);
  end loop;
  v_pw := v_pw || (100 + floor(random() * 900))::text;   -- 13 حرف ورقم

  update auth.users set encrypted_password = extensions.crypt(v_pw, extensions.gen_salt('bf')), updated_at = now() where id = p_id;

  -- ترجع مرة واحدة بس؛ ما تتخزّنش في أي مكان كنص
  return jsonb_build_object('id', v_p.id,
                            'pseudonym', coalesce(v_p.pseudonym, v_p.name),
                            'name', v_p.name,
                            'password', v_pw);
end $$;

-- ---------- 3) قائمة الأعضاء للوحة الإدارة ----------
create or replace function public.cafe_members()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not public.cafe_is_chair() then perform public.cafe_fail('NOT_CHAIR', 'هذا الإجراء لرئيس المجلس فقط.'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,                                   -- الاسم الحقيقي لرئيس المجلس فقط
             'pseudonym', coalesce(p.pseudonym, p.name),
             'role', p.role,
             'joinedAt', public.cafe_ms(p.created_at),
             'points', public.cafe_balance(p.id::text),
             'solved', p.solved)
           order by p.created_at)
      from public.profiles p), '[]'::jsonb);
end $$;

-- ---------- 4) الصلاحيات: للمسجّلين فقط، ولا شيء للزوار ----------
revoke all on function public.cafe_change_own_password(text, text) from public, anon, authenticated;
revoke all on function public.cafe_reset_member_password(uuid) from public, anon, authenticated;
revoke all on function public.cafe_members() from public, anon, authenticated;

grant execute on function public.cafe_change_own_password(text, text) to authenticated;
grant execute on function public.cafe_reset_member_password(uuid) to authenticated;
grant execute on function public.cafe_members() to authenticated;

-- للتحقق بعد التنفيذ:
--   select proname, proacl from pg_proc where proname in
--     ('cafe_change_own_password','cafe_reset_member_password','cafe_members');
