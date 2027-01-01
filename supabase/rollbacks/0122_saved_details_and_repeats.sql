-- Undoes 0122. Forgets saved details, saved items, and store order ratings. Reports stay on the list, without their link to the order.
drop trigger if exists stops_door_words on public.stops;
drop trigger if exists stops_forget_code on public.stops;
drop trigger if exists orders_care_choices on public.orders;
drop trigger if exists removed_addresses_forget on private.removed_addresses;
drop trigger if exists ratings_low on public.ratings;
drop function if exists public.report_shop_order(uuid, text, text, text, uuid[]), public.rate_shop_order(uuid, integer, text), public.save_item(uuid, boolean), public.save_delivery_profile(uuid, jsonb), public.saved_details(),
  private.laundry_low_rating(), private.low_rating(uuid, uuid, uuid, integer, text), private.removed_address_forgets(), private.stop_forget_code(), private.order_care_choices(), private.stop_door_words(), private.care_choices(uuid), private.door_words(uuid);
drop table if exists public.saved_items, public.delivery_profiles;
drop function if exists private.saved_details_on(uuid);
alter table public.claims drop column if exists shop_order_id;
alter table public.shop_orders drop column if exists rating, drop column if exists rating_note, drop column if exists rated_at;
delete from public.ops_alerts where kind = 'low_rating';
alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch'));
do $$
begin
  execute replace(pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure), 'and kind <> ''low_rating'' and not (fingerprint', 'and not (fingerprint');
end;
$$;
delete from public.app_settings where key = 'saved_details';
