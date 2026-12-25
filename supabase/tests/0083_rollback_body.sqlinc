drop function if exists public.resume_driver(uuid), public.pause_driver(uuid, text), public.admin_drivers(), public.admin_order(uuid), public.admin_orders(text, text, timestamptz, integer),
  public.my_order_refund_cents(uuid), public.start_order_refund(uuid, integer, text, text, uuid, uuid), public.admin_daily(integer), public.admin_live_board(date), public.admin_console();
-- Anyone still paused stays that way: is_driver is already false.
drop table if exists private.driver_pauses;

do $$
declare
  v_def text := pg_get_functiondef('public.decide_bag_count(uuid, integer, integer, uuid)'::regprocedure);
begin
  execute replace(v_def,
    'select x.intent, (x.taken - coalesce((select sum(f.amount_cents) from private.order_refunds f where f.stripe_payment_intent_id = x.intent and f.status <> ''failed''), 0))::integer as taken from (',
    'select x.intent, x.taken from (');
end;
$$;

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

drop function if exists private.refund_told(uuid), private.refundable(uuid), private.stop_on_time(public.stops), private.pickup_window_end(timestamptz), private.need_admin(boolean);
-- Refunds that weren't about a bag count have no place in the old table. Stripe still has them.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'order_refunds' and column_name = 'reason') then
    execute 'delete from private.order_refunds where reason <> ''bag_count''';
  end if;
end;
$$;
drop index if exists private.order_refunds_request;
alter table private.order_refunds drop constraint if exists order_refunds_bags_check, drop constraint if exists order_refunds_reason_check,
  drop column if exists reason, drop column if exists note, drop column if exists request_id;
alter table private.order_refunds alter column from_bags set not null, alter column to_bags set not null;
delete from public.app_settings where key = 'admin_console';
