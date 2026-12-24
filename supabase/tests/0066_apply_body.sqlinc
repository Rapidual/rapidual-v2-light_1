-- What stores have earned, and paying it out through Stripe Connect Express.
--
-- Built like driver pay (0063): private.partner_ledger has one row for each thing
-- earned or taken back, a payout covers whole rows, and every Monday morning pays
-- what was earned before it.
--
-- * A sale is the store's items that were really charged for, less our commission.
--   Delivery and sales tax are ours: the tax goes to the state, not to the store.
-- * A refund takes back the store's share only when the store was at fault. When
--   it was us, the store keeps its money.
-- * The commission is written down when the order is made, so changing a partner's
--   rate never changes an old order.
--
-- Off until app_settings partner_payouts says test or live. The app can't change it.
-- Partner ids have no foreign key here on purpose. A store that leaves is still owed.

insert into public.app_settings (key, value) values ('partner_payouts', '{"mode": "off"}') on conflict (key) do nothing;
-- A founder default (docs/marketplace.md): no commission for the first 60 days.
update public.app_settings set value = '{"commission_free_days": 60}' || value where key = 'shop';

-- ── The rate, fixed when they order ────────────────────────
alter table public.partners add column if not exists approved_at timestamptz;
comment on column public.partners.approved_at is 'The first approval. The commission-free days count from here, and pausing doesn''t restart them.';
create or replace function private.first_approval()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'approved' then
    new.approved_at := coalesce(old.approved_at, now());
  end if;
  return new;
end;
$$;
drop trigger if exists partners_first_approval on public.partners;
create trigger partners_first_approval before update of status on public.partners for each row execute function private.first_approval();
update public.partners set approved_at = coalesce(reviewed_at, created_at) where status = 'approved' and approved_at is null;

alter table public.shop_order_stores add column if not exists commission_bps integer check (commission_bps between 0 and 5000);
create or replace function private.set_commission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select case when now() < p.approved_at + make_interval(days => coalesce(private.shop_int('commission_free_days'), 0)) then 0 else p.commission_bps end
  into new.commission_bps from public.stores s join public.partners p on p.id = s.partner_id where s.id = new.store_id;
  return new;
end;
$$;
drop trigger if exists shop_order_stores_commission on public.shop_order_stores;
create trigger shop_order_stores_commission before insert on public.shop_order_stores for each row execute function private.set_commission();
update public.shop_order_stores t set commission_bps = p.commission_bps from public.stores s join public.partners p on p.id = s.partner_id where s.id = t.store_id and t.commission_bps is null;
alter table public.shop_order_stores alter column commission_bps set not null;

-- ── Refunds that say whose fault it was ────────────────────
create table if not exists private.shop_refund_items (
  refund_id uuid not null references private.shop_refunds (id) on delete cascade,
  item_id uuid not null references public.shop_order_items (id) on delete restrict,
  qty integer not null check (qty > 0),
  store_pays boolean not null,
  primary key (refund_id, item_id)
);
create index if not exists shop_refund_items_item on private.shop_refund_items (item_id);
alter table private.shop_refund_items enable row level security;
revoke all on table private.shop_refund_items from public, anon, authenticated;

/* The refund itself is 0064's. This adds who it comes out of. */
create or replace function public.refund_shop_order(p_order uuid, p_items jsonb, p_note text, p_store_pays boolean)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cents integer;
  v_refund uuid;
begin
  if p_store_pays is null then
    raise exception 'Say who it comes out of' using errcode = '22023';
  end if;
  v_cents := public.refund_shop_items(p_order, p_items, p_note);
  -- refund_shop_items holds the order's lock, so the newest one is ours.
  select r.id into v_refund from private.shop_refunds r where r.order_id = p_order and not exists (select 1 from private.shop_refund_items i where i.refund_id = r.id) order by r.created_at desc limit 1;
  insert into private.shop_refund_items (refund_id, item_id, qty, store_pays) select v_refund, x.id, x.qty, p_store_pays from jsonb_to_recordset(p_items) x(id uuid, qty integer);
  return v_cents;
end;
$$;
-- One way in, so no refund is missing its answer.
revoke execute on function public.refund_shop_items(uuid, jsonb, text) from authenticated;

/* An admin's list of store orders, newest first, with what each store and the shopper need. */
create or replace function public.admin_shop_orders(p_limit integer default 50)
returns table (order_id uuid, state text, placed_at timestamptz, customer text, phone text, line1 text, city text, paid_cents integer, refunded_cents integer, stores jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return query
  select o.id, o.state, o.placed_at, u.full_name, u.phone, o.line1, o.city, pay.captured_cents,
    coalesce((select sum(r.cents)::integer from private.shop_refunds r where r.order_id = o.id and r.status <> 'failed'), 0),
    (select jsonb_agg(jsonb_build_object('id', t.store_id, 'name', t.store_name, 'state', t.state, 'phone', s.phone, 'items',
        (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed_qty', i.confirmed_qty, 'refunded_qty', i.refunded_qty) order by i.name, i.id)
         from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id)) order by t.store_name)
     from public.shop_order_stores t join public.stores s on s.id = t.store_id where t.order_id = o.id)
  from public.shop_orders o join private.shop_payments pay on pay.order_id = o.id left join public.profiles u on u.id = o.user_id
  where o.placed_at is not null order by o.placed_at desc limit least(greatest(p_limit, 1), 200);
end;
$$;

-- ── The ledger ─────────────────────────────────────────────
create or replace function private.partner_payouts_mode()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when s.value ->> 'mode' in ('test', 'live') then s.value ->> 'mode' else 'off' end
  from (select (select value from public.app_settings where key = 'partner_payouts') as value) s;
$$;

create table if not exists private.partner_payout_accounts (
  partner_id uuid not null,
  live boolean not null,
  stripe_account_id text not null unique,
  ready boolean not null default false,
  needs_info boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (partner_id, live)
);
create table if not exists private.partner_payouts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null,
  live boolean not null,
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'new' check (status in ('new', 'sent', 'failed')),
  attempt integer not null default 1,
  stripe_transfer_id text unique,
  failure text check (length(failure) <= 200),
  leased_until timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check ((status = 'sent') = (sent_at is not null))
);
create index if not exists partner_payouts_partner on private.partner_payouts (partner_id, created_at desc);
create index if not exists partner_payouts_open on private.partner_payouts (created_at) where status <> 'sent';
create table if not exists private.partner_ledger (
  id bigint generated always as identity primary key,
  partner_id uuid not null,
  kind text not null check (kind in ('sale', 'refund')),
  -- A refund is below zero.
  amount_cents integer not null check (case kind when 'sale' then amount_cents > 0 else amount_cents < 0 end),
  commission_cents integer not null,
  order_id uuid not null,
  -- 'sale:<order>:<store>' or 'refund:<refund>:<store>'.
  source text not null unique,
  earned_at timestamptz not null,
  -- When the order closed. A refund is settled along with the sale it takes back, never ahead of it or a week behind.
  sold_at timestamptz not null,
  payout_id uuid references private.partner_payouts (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists partner_ledger_owed on private.partner_ledger (partner_id, sold_at) where payout_id is null;
create index if not exists partner_ledger_partner on private.partner_ledger (partner_id, earned_at desc);
create index if not exists partner_ledger_payout on private.partner_ledger (payout_id);
alter table private.partner_payout_accounts enable row level security;
alter table private.partner_payouts enable row level security;
alter table private.partner_ledger enable row level security;
revoke all on table private.partner_payout_accounts, private.partner_payouts, private.partner_ledger from public, anon, authenticated;

create or replace function private.keep_partner_ledger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Sales can''t be deleted' using errcode = '42501';
  end if;
  if (new.partner_id, new.kind, new.amount_cents, new.commission_cents, new.order_id, new.source, new.earned_at, new.sold_at) is distinct from (old.partner_id, old.kind, old.amount_cents, old.commission_cents, old.order_id, old.source, old.earned_at, old.sold_at)
     or (old.payout_id is not null and new.payout_id is distinct from old.payout_id) then
    raise exception 'Sales can''t be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists partner_ledger_keep on private.partner_ledger;
create trigger partner_ledger_keep before update or delete on private.partner_ledger for each row execute function private.keep_partner_ledger();

/* Writes any sale or refund that isn't in the ledger yet. Running it twice changes nothing. Null does everyone. */
create or replace function private.post_sales(p_partner uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
  insert into private.partner_ledger (partner_id, kind, amount_cents, commission_cents, order_id, source, earned_at, sold_at)
  select q.partner_id, 'sale', q.items - round(q.items * q.bps / 10000.0), round(q.items * q.bps / 10000.0), q.order_id, 'sale:' || q.order_id || ':' || q.store_id, q.closed_at, q.closed_at
  from (
    select s.partner_id, t.order_id, t.store_id, t.commission_bps as bps, o.closed_at, sum(i.price_cents * i.confirmed_qty)::integer as items
    from public.shop_order_stores t
    join public.stores s on s.id = t.store_id
    join public.shop_orders o on o.id = t.order_id and o.state = 'confirmed'
    join private.shop_payments p on p.order_id = o.id and p.status = 'captured'
    join public.shop_order_items i on i.order_id = t.order_id and i.store_id = t.store_id
    where t.state = 'confirmed' and (p_partner is null or s.partner_id = p_partner)
    group by s.partner_id, t.order_id, t.store_id, t.commission_bps, o.closed_at
  ) q where q.items > 0
  on conflict (source) do nothing;

  -- Our commission on it goes back too: we don't keep a cut of something that was returned.
  insert into private.partner_ledger (partner_id, kind, amount_cents, commission_cents, order_id, source, earned_at, sold_at)
  select q.partner_id, 'refund', -(q.items - round(q.items * q.bps / 10000.0)), -round(q.items * q.bps / 10000.0), q.order_id, 'refund:' || q.refund_id || ':' || q.store_id, q.created_at, q.closed_at
  from (
    select s.partner_id, r.order_id, r.id as refund_id, i.store_id, t.commission_bps as bps, r.created_at, o.closed_at, sum(i.price_cents * x.qty)::integer as items
    from private.shop_refunds r
    join private.shop_refund_items x on x.refund_id = r.id and x.store_pays
    join public.shop_order_items i on i.id = x.item_id
    join public.shop_orders o on o.id = r.order_id
    join public.shop_order_stores t on t.order_id = i.order_id and t.store_id = i.store_id
    join public.stores s on s.id = i.store_id
    where r.status in ('pending', 'succeeded') and (p_partner is null or s.partner_id = p_partner)
    group by s.partner_id, r.order_id, r.id, i.store_id, t.commission_bps, r.created_at, o.closed_at
  ) q where q.items > 0
  on conflict (source) do nothing;
$$;

create or replace function private.my_partner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$ select m.partner_id from public.partner_members m where m.user_id = auth.uid() $$;

/* Everything the store's pay screen shows. The same shape as my_pay(). */
create or replace function public.my_sales()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := private.partner_payouts_mode();
  v_me uuid := private.my_partner_id();
begin
  if v_me is null then
    raise exception 'Only stores have sales' using errcode = '42501';
  end if;
  perform private.post_sales(v_me);
  return jsonb_build_object(
    'mode', v_mode,
    'owed_cents', (select coalesce(sum(l.amount_cents), 0) from private.partner_ledger l where l.partner_id = v_me and l.payout_id is null),
    'due_cents', (select greatest(0, coalesce(sum(l.amount_cents), 0)) from private.partner_ledger l where l.partner_id = v_me and l.payout_id is null and l.sold_at < private.pay_week_start()),
    'sending_cents', (select coalesce(sum(p.amount_cents), 0) from private.partner_payouts p where p.partner_id = v_me and p.status <> 'sent'),
    'next_payday', (private.pay_week_start() at time zone 'America/Los_Angeles')::date + 7,
    'commission_bps', (select case when now() < p.approved_at + make_interval(days => coalesce(private.shop_int('commission_free_days'), 0)) then 0 else p.commission_bps end from public.partners p where p.id = v_me),
    'account', (select jsonb_build_object('ready', a.ready, 'needs_info', a.needs_info) from private.partner_payout_accounts a where a.partner_id = v_me and a.live = (v_mode = 'live')),
    'payouts', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (
      select p.id, p.amount_cents as cents, p.status, coalesce(p.sent_at, p.created_at) as at, (select count(*) from private.partner_ledger l where l.payout_id = p.id) as items
      from private.partner_payouts p where p.partner_id = v_me order by p.created_at desc limit 26) x),
    'entries', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc), '[]') from (
      select l.id, l.kind, l.amount_cents as cents, l.commission_cents, l.order_id, l.earned_at as at, l.payout_id is not null as paid
      from private.partner_ledger l where l.partner_id = v_me order by l.earned_at desc, l.id desc limit 60) x)
  );
end;
$$;

-- ── For the server ─────────────────────────────────────────
/* p_user is who tapped. Null when they don't run a store. */
create or replace function public.partner_payout_account(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('mode', private.partner_payouts_mode(), 'owner', m.partner_id,
    'account', (select a.stripe_account_id from private.partner_payout_accounts a where a.partner_id = m.partner_id and a.live = (private.partner_payouts_mode() = 'live')))
  from public.partner_members m where m.user_id = p_user;
$$;
/* The first account for a partner wins, so two taps can't leave two. */
create or replace function public.save_partner_payout_account(p_owner uuid, p_live boolean, p_account text, p_ready boolean, p_needs_info boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('partner_payout_account:' || p_owner::text, 0));
  insert into private.partner_payout_accounts (partner_id, live, stripe_account_id, ready, needs_info)
  values (p_owner, p_live, p_account, p_ready, p_needs_info)
  on conflict (partner_id, live) do update set ready = excluded.ready, needs_info = excluded.needs_info, updated_at = now()
    where private.partner_payout_accounts.stripe_account_id = excluded.stripe_account_id;
  return (select a.stripe_account_id from private.partner_payout_accounts a where a.partner_id = p_owner and a.live = p_live);
end;
$$;

/* Who has something coming: sales from before this Monday, less refunds on them. A store that owes more than it sold waits until it's back above zero. */
create or replace function private.partner_due(p_live boolean)
returns table (partner_id uuid, cents integer)
language sql
stable
security definer
set search_path = public
as $$
  select l.partner_id, sum(l.amount_cents)::integer from private.partner_ledger l
  join private.partner_payout_accounts a on a.partner_id = l.partner_id and a.live = p_live
  where l.payout_id is null and l.sold_at < private.pay_week_start()
  group by l.partner_id having sum(l.amount_cents) > 0;
$$;
create or replace function public.partner_accounts_due()
returns table (owner uuid, account text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_live boolean := private.partner_payouts_mode() = 'live';
begin
  if private.partner_payouts_mode() = 'off' then return; end if;
  perform private.post_sales();
  return query
    select a.partner_id, a.stripe_account_id from private.partner_payout_accounts a
    where a.live = v_live and (a.partner_id in (select d.partner_id from private.partner_due(v_live) d)
      or exists (select 1 from private.partner_payouts p where p.partner_id = a.partner_id and p.live = a.live and p.status <> 'sent'));
end;
$$;
create or replace function public.claim_partner_payouts(p_live boolean)
returns table (payout_id uuid, account text, cents integer, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  r record;
  v_id uuid;
begin
  -- The key in the function and the switch in the database have to agree.
  if private.partner_payouts_mode() <> (case when p_live then 'live' else 'test' end) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('partner_payouts', 0));
  perform private.post_sales();
  for r in select d.partner_id, d.cents from private.partner_due(p_live) d join private.partner_payout_accounts a on a.partner_id = d.partner_id and a.live = p_live and a.ready loop
    insert into private.partner_payouts (partner_id, live, amount_cents) values (r.partner_id, p_live, r.cents) returning id into v_id;
    update private.partner_ledger l set payout_id = v_id where l.partner_id = r.partner_id and l.payout_id is null and l.sold_at < private.pay_week_start();
  end loop;
  return query
    update private.partner_payouts p set
      attempt = p.attempt + case when p.status = 'failed' then 1 else 0 end, status = 'new', failure = null, leased_until = now() + interval '10 minutes'
    from private.partner_payout_accounts a
    where a.partner_id = p.partner_id and a.live = p.live and a.ready and p.live = p_live and p.status <> 'sent' and (p.leased_until is null or p.leased_until < now())
    returning p.id, a.stripe_account_id, p.amount_cents, p.attempt;
end;
$$;
create or replace function public.finish_partner_payout(p_payout uuid, p_attempt integer, p_transfer text, p_failure text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p private.partner_payouts;
begin
  select * into p from private.partner_payouts where id = p_payout for update;
  if p.id is null or p.status = 'sent' or p_attempt < p.attempt then return; end if;
  if p_transfer is null then
    update private.partner_payouts set status = 'failed', failure = left(coalesce(p_failure, 'Stripe refused it'), 200), leased_until = null where id = p.id;
    perform public.record_backend_error('partner-payout', 'A store payout failed. It is tried again tomorrow.', null, jsonb_build_object('payout', p.id::text, 'reason', left(coalesce(p_failure, ''), 200)));
    return;
  end if;
  update private.partner_payouts set status = 'sent', stripe_transfer_id = p_transfer, sent_at = now(), failure = null, leased_until = null where id = p.id;
  perform private.tell(m.user_id, 'You''ve been paid $' || to_char(p.amount_cents / 100.0, 'FM999990.00'), 'Stripe is sending it to your bank.', '/store-pay', 'partner-payout-' || p.id || '-' || m.user_id)
  from public.partner_members m where m.partner_id = p.partner_id;
end;
$$;

/* Every morning. Calls run-partner-payouts only when there's a store to pay. */
create or replace function public.partner_payouts_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  -- Even when payouts are off, so the record is written close to the sale.
  perform private.post_sales();
  if not exists (select 1 from public.partner_accounts_due()) then
    return 'nothing due';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'partner_payouts_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'partner_payouts_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('partner-payout', 'Stores are due money, but partner_payouts_url or partner_payouts_secret is not set');
    return 'not set up';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 60000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.first_approval()', 'private.set_commission()', 'private.partner_payouts_mode()', 'private.keep_partner_ledger()', 'private.post_sales(uuid)', 'private.my_partner_id()', 'private.partner_due(boolean)',
    'public.refund_shop_order(uuid, jsonb, text, boolean)', 'public.admin_shop_orders(integer)', 'public.my_sales()', 'public.partner_payout_account(uuid)', 'public.save_partner_payout_account(uuid, boolean, text, boolean, boolean)',
    'public.partner_accounts_due()', 'public.claim_partner_payouts(boolean)', 'public.finish_partner_payout(uuid, integer, text, text)', 'public.partner_payouts_tick()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['refund_shop_order(uuid, jsonb, text, boolean)', 'admin_shop_orders(integer)', 'my_sales()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['partner_payout_account(uuid)', 'save_partner_payout_account(uuid, boolean, text, boolean, boolean)', 'partner_accounts_due()', 'claim_partner_payouts(boolean)', 'finish_partner_payout(uuid, integer, text, text)', 'partner_payouts_tick()'] loop
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- Ten minutes after the drivers.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Stores will not be paid on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'partner-payouts';
  perform cron.schedule('partner-payouts', '10 17 * * *', 'select public.partner_payouts_tick()');
end;
$$;
