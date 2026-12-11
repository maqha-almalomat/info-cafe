-- هل يستطيع عضو عادي أن يخالف القواعد من المتصفح مباشرة؟
create or replace function public.tmp_probe(p_sql text) returns text
language plpgsql set search_path = public, pg_temp as $$
begin
  execute p_sql;
  return 'ALLOWED';
exception when others then return 'BLOCKED: ' || sqlerrm;
end $$;
grant execute on function public.tmp_probe(text) to authenticated;

begin;
select set_config('request.jwt.claims', '{"sub":"67ce9ce0-b5f9-4778-9271-a8f0fa365804","role":"authenticated"}', true);
set local role authenticated;
select 'قراءة هوية صاحب الطلب' as المحاولة,
       public.tmp_probe('select requester_id from public.requests') as النتيجة
union all select 'قراءة هوية المجيب',
       public.tmp_probe('select solver_id from public.requests')
union all select 'إضافة نقاط لنفسي في دفتر النقاط',
       public.tmp_probe('insert into public.ledger (from_account,to_account,amount,reason) values (''mint'', auth.uid()::text, 9999, ''grant'')')
union all select 'تغيير دوري إلى رئيس مجلس',
       public.tmp_probe('update public.profiles set role = ''chair'' where id = auth.uid()')
union all select 'تعديل سعر طلب',
       public.tmp_probe('update public.requests set price = 1 where true')
union all select 'حذف طلب',
       public.tmp_probe('delete from public.requests where true');
commit;
