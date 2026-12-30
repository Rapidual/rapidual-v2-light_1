-- Undoes 0140. It stops if anyone ever paid a tip from a link, because this is the record of it. Turn public_tracking_links off first.
do $$
begin
  if exists (select 1 from private.tracking_tips where status in ('paid', 'processing', 'duplicate')) then
    raise exception 'tracking_tips has paid tips in it. Export and empty it first.';
  end if;
end $$;
create or replace function private.swap_line(p_fn regprocedure, p_was text, p_new text)
returns void language plpgsql set search_path = public
as $$
declare
  v_src text := pg_get_functiondef(p_fn);
begin
  if position(p_was in v_src) = 0 then return; end if;
  execute replace(v_src, p_was, p_new);
end;
$$;
do $do$ begin
perform private.swap_line('private.our_payments()', 'and o.stripe_tip_payment_intent_id is not null
  union all
  select t.stripe_payment_intent_id, ''tip'', case when t.order_kind = ''laundry'' then t.order_id end, null, case when t.status = ''paid'' then ''captured'' when t.status in (''new'', ''action'', ''processing'') then ''charging'' else ''failed'' end, t.amount_cents, false, coalesce(t.paid_at, t.created_at), null, t.id
    from private.tracking_tips t where t.stripe_payment_intent_id is not null and not (t.status = ''duplicate'' and t.refunded_cents > 0);', 'and o.stripe_tip_payment_intent_id is not null;');
perform private.swap_line('private.book_lines(date, date)', '    union all select (t.refunded_at at time zone ''America/Los_Angeles'')::date, ''refund-tip:'' || t.id, private.shop_code(t.order_id), a.account, t.refunded_cents * a.sign, ''A tip we gave back. The driver kept theirs'' from private.tracking_tips t cross join (values (''Refunds: tips'', 1), (''Stripe clearing'', -1)) a(account, sign) where t.status = ''paid'' and t.refunded_cents > 0
    -- What drivers earned, and what we sent them.
', '    -- What drivers earned, and what we sent them.
');
perform private.swap_line('private.order_profit(date, date)', 's.captured_cents, (select coalesce(sum(t.amount_cents), 0) from private.tracking_tips t where t.order_id = s.id and t.status = ''paid'')::integer, s.amount_refunded', 's.captured_cents, 0, s.amount_refunded');
perform private.swap_line('private.order_profit(date, date)', '(case when w.tip_status = ''charged'' then w.tip_cents else 0 end + (select coalesce(sum(t.amount_cents), 0) from private.tracking_tips t where t.order_id = w.id and t.status = ''paid''))::integer as tip', 'case when w.tip_status = ''charged'' then w.tip_cents else 0 end as tip');
perform private.swap_line('private.order_profit(date, date)', '(d.kind = ''store'' and (m.shop_order_id = d.id or (m.kind = ''tip'' and m.order_id = d.id))) cross join lateral private.fee_for', '(d.kind = ''store'' and m.shop_order_id = d.id) cross join lateral private.fee_for');
perform private.swap_line('private.money_in()', 'where o.tip_status = ''charged'' and o.tip_cents > 0
  union all
  select t.stripe_payment_intent_id, ''tip'', t.order_id, null, null, t.amount_cents, t.paid_at from private.tracking_tips t where t.status = ''paid''
', 'where o.tip_status = ''charged'' and o.tip_cents > 0
');
if to_regprocedure('public.my_pay_days(date, date)') is not null then
  perform private.swap_line('public.my_pay_days(date, date)', '      case when private.stop_is_fresh(s.status, s.completed_at, s.service_date) then s.customer_name end as customer_name,
', '      s.customer_name,
');
  perform private.swap_line('public.my_tip_lines(date, date)', '      else p.route_date
    end between p_from and p_to
  union all select * from public.my_link_tips(p_from, p_to)
', '      else p.route_date
    end between p_from and p_to
');
  execute replace(replace(pg_get_functiondef('public.my_pay_days(date, date)'::regprocedure), 'public.my_pay_days(', 'public.driver_earnings('), ' STABLE SECURITY DEFINER
', ' STABLE
');
  execute replace(replace(pg_get_functiondef('public.my_tip_lines(date, date)'::regprocedure), 'public.my_tip_lines(', 'public.driver_attributed_tips('), ' STABLE SECURITY DEFINER
', ' STABLE
');
  drop function public.my_pay_days(date, date);
  drop function public.my_tip_lines(date, date);
end if;
perform private.swap_line('public.reserve_order_tip(uuid, uuid, integer)', '  if exists (select 1 from private.tracking_tips t where t.order_id = p_order and t.status = ''paid'') then
    return jsonb_build_object(''ok'', false, ''code'', ''already_tipped'', ''amount_cents'', (select t.amount_cents from private.tracking_tips t where t.order_id = p_order and t.status = ''paid''));
  end if;
  if exists (select 1 from private.tracking_tips t where t.order_id = p_order and t.status in (''new'', ''action'', ''processing'') and t.updated_at > now() - interval ''15 minutes'') then
    return jsonb_build_object(''ok'', false, ''code'', ''amount_reserved'');
  end if;
  if v.stripe_payment_method_id is null then
    return jsonb_build_object(''ok'', false, ''code'', ''no_card'');', '  if v.stripe_payment_method_id is null then
    return jsonb_build_object(''ok'', false, ''code'', ''no_card'');');
end $do$;
drop function private.swap_line(regprocedure, text, text);
drop function if exists public.my_link_tips(date, date), public.tracking_tip_refunded(text, integer), public.tracking_tip_to_check(text, uuid), public.settle_tracking_tip(uuid, text, text, integer), public.reserve_tracking_tip(text, text, uuid, integer, text), public.tracking_tip_state(uuid), private.link_tip_for(uuid, text), private.link_tips_on();
drop table if exists private.tracking_tips;
