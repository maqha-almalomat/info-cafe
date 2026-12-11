-- ============================================================
-- مقهى المعلومات — الرتب والأرقام
-- ============================================================
-- قرار أحمد:
--   * الأعضاء الجدد يبدأوا من صفر (مش 100).
--   * مهمة صغيرة 5، مهمة كبيرة 15.
--   * رتبتين: «عضو» عند 50، و«من أهل المكان» عند 300.
--   * الرتبة تظهر جنب الاسم المستعار وعلى البطاقة.
--
-- الرتبة بتتحسب على اللي العضو كسبه فعلاً (مستحقات المهام + أي منح من الإدارة)،
-- مش على رصيده الحالي: عشان لو صرف نقاطه ما ينزلش رتبة.
--
-- «عضو جديد» هي حالة البداية قبل 50 (لازم يكون فيه اسم للحالة دي، وإلا
-- الرتبة مش هتظهر لحد ما يوصل 50).
--
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.

-- ---------- 1) الأعضاء الجدد من صفر ----------
alter table public.cafe_config alter column initial_points set default 0;
update public.cafe_config set initial_points = 0 where initial_points = 100;
-- أقل سعر بقى 5 (مهمة صغيرة) — الكبيرة 15 من الواجهة
update public.cafe_config set min_price = 5 where min_price < 5;
-- قرار أحمد: شيل نسبة الموقع — اللي بيجاوب ياخد 5 و15 كاملة
update public.cafe_config set site_cut_percent = 0 where site_cut_percent <> 0;


-- ---------- 1ب) التسجيل: ما يعملش منح بقيمة صفر ----------
create or replace function public.cafe_register(p_name text, p_invite text, p_pseudonym text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_alias text := btrim(coalesce(p_pseudonym, ''));
  v_inv public.invites;
  v_cfg public.cafe_config;
  v_at timestamptz := public.cafe_now();
  v_p public.profiles;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;

  select * into v_p from public.profiles where id = v_uid;
  if found then
    return jsonb_build_object('id', v_p.id, 'name', v_p.name,
                              'pseudonym', coalesce(v_p.pseudonym, v_p.name), 'role', v_p.role);
  end if;

  select * into v_cfg from public.cafe_config;

  if char_length(v_name) < 2 or char_length(v_name) > 30 then
    perform public.cafe_fail('BAD_NAME', 'الاسم من 2 إلى 30 حرفًا.');
  end if;
  if v_alias = '' then v_alias := v_name; end if;
  if char_length(v_alias) < 2 or char_length(v_alias) > 20 then
    perform public.cafe_fail('BAD_ALIAS', 'الاسم المستعار من 2 إلى 20 حرفًا.');
  end if;
  if exists (select 1 from public.profiles p where lower(coalesce(p.pseudonym, p.name)) = lower(v_alias)) then
    perform public.cafe_fail('ALIAS_TAKEN', 'الاسم المستعار مستخدم، جرّب غيره.');
  end if;
  if exists (select 1 from public.profiles p where lower(p.name) = lower(v_name)) then
    perform public.cafe_fail('NAME_TAKEN', 'الاسم مستخدم.');
  end if;

  select * into v_inv from public.invites
   where code = upper(btrim(coalesce(p_invite, ''))) for update;
  if not found then perform public.cafe_fail('BAD_INVITE', 'رابط الدعوة غير صالح.'); end if;
  if v_inv.used_by is not null then perform public.cafe_fail('INVITE_USED', 'رابط الدعوة استُخدم من قبل.'); end if;

  insert into public.profiles (id, name, pseudonym, role, created_at)
  values (v_uid, v_name, v_alias, v_inv.role, v_at) returning * into v_p;

  update public.invites set used_by = v_uid where code = v_inv.code;
  -- الأعضاء الجدد من صفر: ما نعملش حركة بقيمة صفر (الدفتر بيرفض المقدار الصفري)
  if coalesce(v_cfg.initial_points, 0) > 0 then
    perform public.cafe_transfer('mint', v_uid::text, v_cfg.initial_points, 'grant', null, v_at);
  end if;

  return jsonb_build_object('id', v_p.id, 'name', v_p.name,
                            'pseudonym', v_p.pseudonym, 'role', v_p.role);
end $$;
-- ---------- 2) اللي كسبه العضو فعلاً ----------
create or replace function public.cafe_points_earned(p_id uuid) returns int
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(l.amount), 0)::int
    from public.ledger l
   where l.to_account = p_id::text
     and l.reason in ('payout','grant');
$$;

-- ---------- 3) الرتبة من الرقم ----------
create or replace function public.cafe_rank(p_earned int) returns text
language sql immutable as $$
  select case
           when coalesce(p_earned, 0) >= 300 then 'من أهل المكان'
           when coalesce(p_earned, 0) >= 50  then 'عضو'
           else 'عضو جديد'
         end;
$$;

-- ---------- 4) إحصاء العضو الحالي (رصيده، اللي كسبه، رتبته) ----------
create or replace function public.cafe_my_stats() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_earned int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  v_earned := public.cafe_points_earned(v_uid);
  return jsonb_build_object(
    'points', public.cafe_balance(v_uid::text),
    'earned', v_earned,
    'rank', public.cafe_rank(v_earned),
    'nextRank', case when v_earned >= 300 then null when v_earned >= 50 then 'من أهل المكان' else 'عضو' end,
    'nextAt', case when v_earned >= 300 then null when v_earned >= 50 then 300 else 50 end);
end $$;

-- ---------- 5) الصلاحيات ----------
revoke all on function public.cafe_points_earned(uuid) from public, anon, authenticated;
revoke all on function public.cafe_my_stats() from public, anon, authenticated;
grant execute on function public.cafe_my_stats() to authenticated;
-- cafe_rank نصية بحتة، تنفع للقراءة من أي حد
grant execute on function public.cafe_rank(int) to anon, authenticated;

-- للتحقق بعد التنفيذ:
--   select public.cafe_rank(0), public.cafe_rank(50), public.cafe_rank(299), public.cafe_rank(300);
--   select initial_points from public.cafe_config;
