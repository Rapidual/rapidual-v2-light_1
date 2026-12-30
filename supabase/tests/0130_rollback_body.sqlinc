-- Undoes 0130. Messages already sent stay. Which step each was, and who sent one again, go.
drop trigger if exists push_dispatches_mark on public.push_dispatches;
drop trigger if exists push_dispatches_also on public.push_dispatches;
drop trigger if exists orders_say_booked on public.orders;
drop trigger if exists shop_orders_say_placed on public.shop_orders;
drop trigger if exists return_handoffs_say_clean on public.return_handoffs;
drop function if exists public.resend_update(text), public.update_log(text, text), public.order_timeline(text, uuid), public.order_updates(), private.still_true(public.push_dispatches), private.update_state(public.push_dispatches), private.bags_at(uuid, public.bag_custody), private.steps(text[], timestamptz[], integer, boolean),
  private.say_clean(), private.say_placed(), private.say_booked(), private.also_send(), private.mark_update(), private.after_quiet(timestamptz), private.milestone_of(text, text);
drop table if exists private.update_resends;
drop index if exists public.push_dispatches_log;
drop index if exists public.push_dispatches_order;
alter table public.push_dispatches drop column if exists milestone, drop column if exists order_id;
update public.notification_choices set muted = array(select m from unnest(muted) m where m not in ('order.confirmed', 'order.bought', 'laundry.ready')) where muted && array['order.confirmed', 'order.bought', 'laundry.ready'];
alter table public.notification_choices drop constraint if exists notification_choices_muted_check;
alter table public.notification_choices add constraint notification_choices_muted_check check (muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered', 'laundry.driver_on_way', 'job.accepted', 'job.on_way', 'shop.on_way', 'shop.delivered'] and array_position(muted, null) is null);
delete from public.notification_outbox where milestone in ('order_confirmed', 'store_purchased', 'ready_for_return');
alter table public.notification_outbox drop constraint if exists notification_outbox_milestone_check;
alter table public.notification_outbox add constraint notification_outbox_milestone_check check (milestone in ('pickup_en_route', 'driver_arriving_soon', 'bags_picked_up', 'bags_scanned_washhq', 'washhq_washing_folding', 'out_for_delivery', 'delivered_with_pod', 'retail_item_substitution', 'post_delivery_48h_check'));
delete from public.app_settings where key = 'order_updates';
