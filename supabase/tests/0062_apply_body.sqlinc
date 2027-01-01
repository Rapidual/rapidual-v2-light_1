-- "The bag count is wrong": the customer says how many they sent, an admin
-- decides, and the difference goes back to their card.
--
-- * One report per order. After that they call.
-- * The refund is the counted price less the right price. The trip, the night
--   fee, and the tip stay. The function works it out with the same price code
--   that charged them, and the database checks it against what was taken.
-- * One row in private.order_refunds per Stripe refund, written before Stripe is
--   asked, so a lost answer is asked again with the same key and never pays twice.
-- * The order keeps the count and the charge as they were. The refund is beside it.

alter table public.claims add column if not exists claimed_bags integer check (claimed_bags between 1 and 40);
alter table public.claims drop constraint if exists claims_claimed_bags;
alter table public.claims add constraint claims_claimed_bags check ((issue = 'bag_count') = (claimed_bags is not null));
create unique index if not exists claims_one_bag_count on public.claims (order_id) where issue = 'bag_count';
comment on column public.claims.claimed_bags is 'How many bags the customer says they sent. Only on a bag_count report.';

drop policy if exists "member adds own reports" on public.claims;
drop policy if exists "member adds own reports" on public.claims;
create policy "member adds own reports" on public.claims
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and issue in ('missing', 'damage', 'redo', 'late', 'other', 'bag_count')
    and (order_id is null or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()))
    and (retail_order_id is null or exists (select 1 from public.retail_orders r where r.id = retail_order_id and r.user_id = auth.uid()))
    -- Only a count we made, and only one that was too high. A bag we lost is "missing".
    and (issue <> 'bag_count' or exists (
      select 1 from public.orders o where o.id = order_id and o.counted_at is not null and claimed_bags < o.bag_count
    ))
  );

create table if not exists private.order_refunds (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid references public.claims (id) on delete set null,
  order_id uuid not null references public.orders (id) on delete cascade,
  from_bags integer not null,
  to_bags integer not null check (to_bags >= 1 and to_bags < from_bags),
  amount_cents integer not null check (amount_cents > 0),
  stripe_payment_intent_id text not null,
  -- new: written, and Stripe hasn't confirmed it. pending: Stripe has it.
  status text not null default 'new' check (status in ('new', 'pending', 'succeeded', 'failed')),
  attempt integer not null default 1,
  stripe_refund_id text unique,
  failure text check (length(failure) <= 200),
  decided_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists order_refunds_order on private.order_refunds (order_id);
create index if not exists order_refunds_claim on private.order_refunds (claim_id);
alter table private.order_refunds enable row level security;
revoke all on table private.order_refunds from public, anon, authenticated;

create or replace function private.count_answer(p_claim uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.claims;
  v_cents integer;
  v_to integer;
  v_title text;
  v_body text;
  v_key text := 'bag-count-' || p_claim;
begin
  update public.claims set status = 'resolved', resolved_at = now() where id = p_claim and status <> 'resolved';
  select * into c from public.claims where id = p_claim;
  select sum(amount_cents), max(to_bags) into v_cents, v_to from private.order_refunds where claim_id = p_claim;
  if v_cents is null then
    v_title := 'We checked your bag count';
    v_body := 'The count on your receipt is right. Call us if it still looks wrong.';
  else
    v_title := '$' || to_char(v_cents / 100.0, 'FM999990.00') || ' is on its way back';
    v_body := 'You sent ' || v_to || case when v_to = 1 then ' bag' else ' bags' end || '. Banks usually take 5 to 10 days to show a refund.';
  end if;
  insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url, inbox_at, attempt_count, next_attempt_at)
  values (v_key, c.user_id, v_title, v_body, 'receipt', '/receipt/' || c.order_id, now(), 1, now())
  on conflict (dedupe_key) do nothing;
  if found then
    insert into public.notifications (user_id, title, body, icon, url, dedupe_key)
    values (c.user_id, v_title, v_body, 'receipt', '/receipt/' || c.order_id, v_key);
  end if;
end;
$$;
revoke all on function private.count_answer(uuid) from public, anon, authenticated;

/* What an admin needs to decide one, and what the function needs to price it. */
create or replace function public.bag_count_case(p_claim uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.claims;
  o public.orders;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'Only an admin can read this' using errcode = '42501';
  end if;
  select * into c from public.claims where id = p_claim and issue = 'bag_count';
  select * into o from public.orders where id = c.order_id;
  if o.id is null then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'order_id', o.id,
    'status', c.status,
    'claimed_bags', c.claimed_bags,
    'counted_bags', o.bag_count,
    'booked_bags', o.estimated_bag_count,
    'scanned_bags', (select count(distinct x.tag_id) from public.stop_scans x join public.stops s on s.id = x.stop_id where s.order_id = o.id and s.kind = 'laundry_pickup'),
    'promo_code', o.promo_code,
    'amount_cents', o.amount_cents,
    'paid', o.paid,
    'photos', (select coalesce(jsonb_agg(p.storage_path order by p.captured_at), '[]') from public.custody_photos p where p.order_id = o.id),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('cents', r.amount_cents, 'to_bags', r.to_bags, 'status', r.status, 'failure', r.failure) order by r.created_at), '[]')
                from private.order_refunds r where r.claim_id = c.id)
  );
end;
$$;

/*
 * The decision. p_bags null keeps the count. Otherwise it writes the refunds to
 * send, newest charge first, and returns the ones Stripe still has to be asked
 * for. Calling it again returns the same ones.
 */
create or replace function public.decide_bag_count(p_claim uuid, p_bags integer, p_cents integer, p_admin uuid)
returns table (refund_id uuid, intent text, cents integer, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  c public.claims;
  o public.orders;
  v_left integer := p_cents;
  v_take integer;
  r record;
begin
  select * into c from public.claims where id = p_claim and issue = 'bag_count' for update;
  if c.id is null then
    raise exception 'Report not found' using errcode = 'P0002', hint = 'missing';
  end if;

  if exists (select 1 from private.order_refunds f where f.claim_id = c.id) then
    if p_bags is distinct from (select max(f.to_bags) from private.order_refunds f where f.claim_id = c.id) then
      raise exception 'A refund for a different count already started' using errcode = 'P0001', hint = 'started';
    end if;
    update private.order_refunds f set status = 'new', attempt = f.attempt + 1, failure = null, stripe_refund_id = null, updated_at = now()
      where f.claim_id = c.id and f.status = 'failed';
  else
    if c.status = 'resolved' then
      raise exception 'This one is already answered' using errcode = 'P0001', hint = 'answered';
    end if;
    if p_bags is null then
      perform private.count_answer(c.id);
      return;
    end if;
    select * into o from public.orders where id = c.order_id for update;
    if o.paid is not true then
      raise exception 'This card hasn''t been charged. Count the bags again in WashHQ instead.' using errcode = 'P0001', hint = 'unpaid';
    end if;
    if p_bags < 1 or p_bags >= o.bag_count or p_cents < 1 or p_cents > o.amount_cents then
      raise exception 'That isn''t a refund' using errcode = '22023', hint = 'amount';
    end if;
    for r in
      select x.intent, x.taken from (
        select j.stripe_payment_intent_id as intent, j.captured_cents as taken, j.created_at as at
          from public.job_charges j join public.jobs b on b.id = j.job_id where b.order_id = o.id and j.status = 'captured'
        union all
        select o.stripe_payment_intent_id, o.amount_cents, o.counted_at
          where not exists (select 1 from public.jobs b join public.job_charges j on j.job_id = b.id where b.order_id = o.id)
      ) x where x.intent is not null order by x.at desc
    loop
      v_take := least(v_left, r.taken);
      continue when v_take <= 0;
      insert into private.order_refunds (claim_id, order_id, from_bags, to_bags, amount_cents, stripe_payment_intent_id, decided_by)
      values (c.id, o.id, o.bag_count, p_bags, v_take, r.intent, p_admin);
      v_left := v_left - v_take;
    end loop;
    if v_left > 0 then
      raise exception 'The charges on this order don''t add up to that refund' using errcode = 'P0001', hint = 'amount';
    end if;
    update public.claims set status = 'reviewing' where id = c.id;
  end if;

  return query select f.id, f.stripe_payment_intent_id, f.amount_cents, f.attempt
    from private.order_refunds f where f.claim_id = c.id and f.status = 'new' order by f.created_at, f.id;
end;
$$;

/* What Stripe said, from our own call or from its webhook, in either order. */
create or replace function public.finish_order_refund(p_refund uuid, p_attempt integer, p_status text, p_stripe_id text, p_failure text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  f private.order_refunds;
begin
  if p_status not in ('pending', 'succeeded', 'failed') then
    raise exception 'Unknown refund status' using errcode = '22023';
  end if;
  select * into f from private.order_refunds where id = p_refund for update;
  if f.id is null then return false; end if;
  -- An answer about an earlier try, or older news about this one.
  if p_attempt < f.attempt then return true; end if;
  if f.stripe_refund_id is not null and p_stripe_id is not null and f.stripe_refund_id <> p_stripe_id then return true; end if;
  if f.status = p_status or (f.status in ('succeeded', 'failed') and p_status = 'pending') then return true; end if;

  update private.order_refunds set status = p_status, stripe_refund_id = coalesce(p_stripe_id, stripe_refund_id),
    failure = case when p_status = 'failed' then left(coalesce(p_failure, 'Stripe refused it'), 200) end, updated_at = now()
    where id = f.id;

  if p_status = 'failed' then
    update public.claims set status = 'reviewing', resolved_at = null where id = f.claim_id;
    perform public.record_backend_error('order-refund', 'A bag count refund failed. Try it again in Admin, Reports.', null,
      jsonb_build_object('refund', f.id::text, 'order', f.order_id::text));
  elsif f.claim_id is not null and not exists (select 1 from private.order_refunds x where x.claim_id = f.claim_id and x.status in ('new', 'failed')) then
    perform private.count_answer(f.claim_id);
  end if;
  return true;
end;
$$;

/* What the customer sees on the receipt. Null when they haven't reported the count. */
create or replace function public.my_bag_count_report(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'claimed_bags', c.claimed_bags,
    'answered', c.status = 'resolved',
    'refund_cents', (select coalesce(sum(r.amount_cents), 0) from private.order_refunds r where r.claim_id = c.id and r.status in ('pending', 'succeeded')),
    'to_bags', (select max(r.to_bags) from private.order_refunds r where r.claim_id = c.id)
  )
  from public.claims c where c.order_id = p_order and c.issue = 'bag_count' and c.user_id = auth.uid();
$$;

/* Refunds in the last p_days days, for Numbers. */
create or replace function public.refunded_cents(p_days integer default 30)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return (select coalesce(sum(r.amount_cents), 0) from private.order_refunds r
    where r.status in ('pending', 'succeeded')
      and r.created_at >= ((now() at time zone 'America/Los_Angeles')::date - (p_days - 1))::timestamp at time zone 'America/Los_Angeles');
end;
$$;

revoke all on function public.bag_count_case(uuid), public.my_bag_count_report(uuid), public.refunded_cents(integer),
  public.decide_bag_count(uuid, integer, integer, uuid), public.finish_order_refund(uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.bag_count_case(uuid) to authenticated, service_role;
grant execute on function public.my_bag_count_report(uuid), public.refunded_cents(integer) to authenticated;
grant execute on function public.decide_bag_count(uuid, integer, integer, uuid), public.finish_order_refund(uuid, integer, text, text, text) to service_role;
