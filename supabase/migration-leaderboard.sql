-- ============================================================
-- مقهى المعلومات — لوحة الإنجاز (المرحلة 2)
-- ترتيب الأعضاء بالأسماء المستعارة فقط. الإحصاءات تُحسب من الطلبات ودفتر النقاط
-- (لا أرقام مخزّنة يمكن التلاعب بها)، والأوزان في src/domain.js → LEADERBOARD.
-- يُنفَّذ مرة واحدة في SQL Editor. آمن للتكرار.
-- ============================================================

create index if not exists requests_solver_delivered_idx
  on public.requests (solver_id) where delivered_at is not null;
create index if not exists ledger_payout_to_idx
  on public.ledger (to_account) where reason = 'payout';

create or replace function public.cafe_leaderboard() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    perform public.cafe_fail('NO_USER', 'الحساب مش مكتمل. اعمل حساب جديد برمز دعوة.');
  end if;

  return coalesce((
    select jsonb_agg(row order by (row->>'solved')::int desc,
                              coalesce((row->>'acceptRate')::numeric, -1) desc,
                              (row->>'pointsEarned')::int desc,
                              row->>'pseudonym')
    from (
      select jsonb_build_object(
        'pseudonym', coalesce(p.pseudonym, p.name),   -- الاسم المستعار فقط، أبدًا الاسم الحقيقي
        'me', p.id = v_uid,
        'chair', p.role = 'chair',
        'joinedAt', public.cafe_ms(p.created_at),
        'solved', p.solved,                            -- طلبات صُرفت نقاطها فعليًا
        'delivered', coalesce(d.n, 0),                 -- سلّم إجابات
        'accepted', coalesce(a.n, 0),                  -- منها ما قُبل
        'acceptRate', case when coalesce(d.n, 0) > 0
                           then round(coalesce(a.n, 0) * 100.0 / d.n) else null end,
        'pointsEarned', coalesce(e.pts, 0)             -- مستحقات المهام (بلا الرصيد الابتدائي)
      ) as row
      from public.profiles p
      left join lateral (select count(*) as n from public.requests r
                          where r.solver_id = p.id and r.delivered_at is not null) d on true
      left join lateral (select count(*) as n from public.requests r
                          where r.solver_id = p.id and r.accepted_at is not null) a on true
      left join lateral (select sum(l.amount)::int as pts from public.ledger l
                          where l.to_account = p.id::text and l.reason = 'payout') e on true
    ) s
  ), '[]'::jsonb);
end $$;

revoke all on function public.cafe_leaderboard() from public, anon, authenticated;
grant execute on function public.cafe_leaderboard() to authenticated;

select count(*) as members from public.profiles;
