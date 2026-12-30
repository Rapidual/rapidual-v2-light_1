-- Undoes 0125. Rates, measured miles, and Ops' corrections go. Money already written down for a driver stays theirs, so if
-- any has been, this stops. Turn 'driver_pay' off instead.
do $$
begin
  if exists (select 1 from private.driver_ledger where kind in ('laundry', 'store', 'bundle', 'miles', 'top_up')) then
    raise exception 'Drivers have earned route pay. Turn driver_pay off instead of removing it.';
  end if;
  execute regexp_replace(pg_get_functiondef('private.post_earnings(uuid)'::regprocedure), E'\\n  select private\\.post_route_pay\\(p_driver\\);', '');
end;
$$;
drop trigger if exists driver_locations_miles on public.driver_locations;
drop function if exists public.driver_pay(), public.my_earnings(date, date), public.save_pay_rates(date, jsonb), public.driver_pay_board(date), public.fix_driver_miles(uuid, date, numeric, text),
  private.period_pay(uuid, date), private.post_route_pay(uuid), private.pay_days(uuid, date, date), private.engaged_days(uuid, date, date), private.count_miles(), private.pay_period_start(date), private.floor_rates(date), private.pay_rule(date);
drop table if exists private.driver_day_fixes, private.driver_anchor, private.driver_miles, private.driver_pay_rules;
alter table private.driver_ledger drop constraint if exists driver_ledger_kind_check;
alter table private.driver_ledger add constraint driver_ledger_kind_check check (kind in ('trip', 'tip', 'cancel_fee'));
alter table public.driver_prop22_periods drop constraint if exists driver_prop22_periods_driver_id_fkey;
alter table public.driver_prop22_periods add constraint driver_prop22_periods_driver_id_fkey foreign key (driver_id) references auth.users (id) on delete restrict;
delete from public.app_settings where key = 'driver_pay';
