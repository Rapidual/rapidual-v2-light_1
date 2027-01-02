-- 0144: Fewer bags at the door than they booked, and nobody's bags at all.
--
-- * Someone books three bags and leaves two. The driver scans two and reports a wrong count. The third tag was never on a bag, but it
--   stayed on the order as "tagged", and an order is only as far along as its slowest bag. So the customer saw "Scheduled" while their
--   clothes were being washed, and could still cancel. At the end, the return asked for a bag that didn't exist, and with the loading
--   check on, the driver couldn't even start it. Now the tags nobody scanned come off the order. WashHQ's count still decides the price,
--   and if there was a third bag after all, counting three gives it a new tag.
-- * Nobody put any bags out. The customer hears about it right away, and how to book again. Off with the other updates: 'order_updates'.

create or replace function private.pickup_fell_short()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
begin
  if new.exception = 'wrong_bag_count' then
    if exists (select 1 from public.bags b where b.order_id = new.order_id and b.custody <> 'tagged') then
      delete from public.bags b where b.order_id = new.order_id and b.custody = 'tagged';
    end if;
  elsif new.exception = 'no_show' and not exists (select 1 from public.bags b where b.order_id = new.order_id and b.custody <> 'tagged') then
    -- A Pick up now trip ends from the wait timer, which has a fee and says its own thing.
    select o.user_id into v_user from public.orders o where o.id = new.order_id and not exists (select 1 from public.jobs j where j.order_id = o.id and j.mode = 'on_demand');
    if v_user is not null and private.switch_on('order_updates', v_user) then
      begin
        perform private.tell(v_user, 'We came for your laundry', 'Your driver didn''t find any bags. You weren''t charged. Book another day in the app, or call us and we''ll sort it out.', '/orders/' || new.order_id, 'no-bags-' || new.id);
      exception when others then
        -- The driver's report stands whatever happens here.
        raise warning 'pickup_fell_short: % %', sqlstate, sqlerrm;
      end;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.pickup_fell_short() from public, anon, authenticated;
drop trigger if exists stops_fell_short on public.stops;
create trigger stops_fell_short after update of status on public.stops for each row
  when (new.kind = 'laundry_pickup' and new.order_id is not null and new.status = 'exception' and old.status is distinct from new.status)
  execute function private.pickup_fell_short();

-- Anyone already stuck this way.
delete from public.bags b using public.stops s
  where s.order_id = b.order_id and s.kind = 'laundry_pickup' and s.status = 'exception' and s.exception = 'wrong_bag_count' and b.custody = 'tagged'
    and exists (select 1 from public.bags x where x.order_id = b.order_id and x.custody <> 'tagged');
