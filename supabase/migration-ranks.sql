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
