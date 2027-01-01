-- Undoes 0124. Forgets flags, ready times, and who asked for offers. Nothing about a bag or an order changes.
drop trigger if exists bags_order_ready on public.bags;
drop trigger if exists ops_alerts_plant on public.ops_alerts;
drop function if exists public.plant_board(), public.my_add_on(), public.set_offer_push(boolean), public.ready_returns(date), public.flag_order(uuid, text, text, text, uuid),
  private.order_ready(), private.add_on_for(uuid), private.plant_flag_answered(), private.on_the_bench();
drop table if exists public.offer_choices, public.return_handoffs, public.plant_flags;
drop function if exists private.switch_on(text, uuid);
delete from public.ops_alerts where kind = 'plant_flag';
alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch', 'low_rating'));
do $$
begin
  execute replace(pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure), 'and kind not in (''low_rating'', ''plant_flag'')', 'and kind <> ''low_rating''');
  execute replace(pg_get_functiondef('public.problem_reports(boolean, integer)'::regprocedure), 'a.issue, a.details, a.photo_path, a.status', 'a.issue, a.details, null::text, a.status');
end;
$$;
alter table public.ops_alerts drop column if exists photo_path;
alter table public.delivery_profiles drop constraint if exists delivery_profiles_can_do;
delete from public.app_settings where key in ('plant_station', 'laundry_add_on');
