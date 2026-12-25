drop trigger if exists earn_referral on public.orders;
drop trigger if exists tell_shop_step on public.shop_orders;
drop trigger if exists tell_job_step on public.jobs;

create or replace function public.enqueue_laundry_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
  v_driver text;
begin
  if new.stage is not distinct from old.stage then
    return new;
  end if;

  if new.stage = 'picked_up' then
    v_event := 'laundry.picked_up';
    v_key := 'picked_up';
    v_icon := 'checkmark-circle';
  elsif new.stage = 'at_washhq' then
    v_event := 'laundry.at_washhq';
    v_key := 'at_washhq';
    v_icon := 'business';
  elsif new.stage = 'driver_enroute_delivery' then
    v_event := 'laundry.out_for_return';
    v_key := 'out_for_return';
    v_icon := 'car';
    select nullif(btrim(p.full_name), '')
      into v_driver
    from stops s
    join profiles p on p.id = s.assigned_driver_id
    where s.order_id = new.id
      and s.kind = 'laundry_return'
      and s.assigned_driver_id is not null
    limit 1;
  elsif new.stage = 'delivered' then
    v_event := 'laundry.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  perform set_config('push.source', 'enqueue_laundry_status_push', true);
  begin
    perform public.dispatch_push(
      new.user_id,
      'laundry:' || new.id::text || ':' || v_key,
      v_event,
      jsonb_strip_nulls(jsonb_build_object(
        'bagCount', new.bag_count,
        'driverName', v_driver
      )),
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_laundry_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.enforce_promo_once()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.promo_code := nullif(upper(btrim(new.promo_code)), '');

  if tg_op = 'UPDATE' then
    if new.promo_code is not distinct from old.promo_code and new.user_id is not distinct from old.user_id then
      return new;
    end if;
    -- The price is set when WashHQ counts. A customer can't change the code after that.
    if old.counted_at is not null and coalesce(auth.role(), '') in ('authenticated', 'anon') then
      new.promo_code := old.promo_code;
      return new;
    end if;
  end if;

  if new.promo_code is null or new.user_id is null then
    return new;
  end if;

  -- Two bookings at the same moment take turns here, so both can't use it.
  perform pg_advisory_xact_lock(hashtextextended('promo:' || new.user_id::text || ':' || new.promo_code, 0));
  if exists (
    select 1 from public.orders o
    where o.user_id = new.user_id and o.id <> new.id and upper(btrim(o.promo_code)) = new.promo_code
  ) then
    raise exception 'You already used that code.' using hint = 'promo_used';
  end if;
  return new;
end;
$$;

drop function if exists private.earn_referral(), private.tell_shop_step(), private.tell_job_step(), public.use_referral(text), public.my_referral(), private.give_credit(uuid, integer, text, uuid), private.random_code(integer),
  public.laundry_tracking(uuid), private.stop_eta_words(uuid), private.stop_plan(uuid), public.delight(), private.referral_terms(), private.delight(text);
drop table if exists public.customer_credits;

drop policy if exists "read own referral" on public.referrals;
drop policy if exists "own referral" on public.referrals;
create policy "own referral" on public.referrals for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant insert, update, delete, truncate on table public.referrals to anon, authenticated;
alter table public.referrals drop column if exists thanks_cents;

update public.notification_choices set muted = array(select m from unnest(muted) m where m in ('laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered'))
where not muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered'];
alter table public.notification_choices drop constraint if exists notification_choices_muted_check;
alter table public.notification_choices add constraint notification_choices_muted_check check (
  muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered']
  and array_position(muted, null) is null
);
update public.ratings set driver = quality where driver is null;
alter table public.ratings alter column driver set not null;
delete from public.app_settings where key in ('delight', 'referrals');
