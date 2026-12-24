-- Undo 0062. It stops if a refund was ever sent, because this table is the only
-- record here of who sent it and why.
do $$
begin
  if exists (select 1 from private.order_refunds) then
    raise exception 'order_refunds has refunds in it. Export and empty it first.';
  end if;
end $$;
drop function if exists public.refunded_cents(integer);
drop function if exists public.my_bag_count_report(uuid);
drop function if exists public.finish_order_refund(uuid, integer, text, text, text);
drop function if exists public.decide_bag_count(uuid, integer, integer, uuid);
drop function if exists public.bag_count_case(uuid);
drop function if exists private.count_answer(uuid);
drop table if exists private.order_refunds;

-- The older app and policy don't know this kind of report. Keep the words.
update public.claims set issue = 'other', details = left('Bag count: says they sent ' || claimed_bags || '. ' || coalesce(details, ''), 2000), claimed_bags = null
  where issue = 'bag_count';
drop policy if exists "member adds own reports" on public.claims;
create policy "member adds own reports" on public.claims
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and issue in ('missing', 'damage', 'redo', 'late', 'other')
    and (order_id is null or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()))
    and (retail_order_id is null or exists (select 1 from public.retail_orders r where r.id = retail_order_id and r.user_id = auth.uid()))
  );
drop index if exists public.claims_one_bag_count;
alter table public.claims drop constraint if exists claims_claimed_bags, drop column if exists claimed_bags;
