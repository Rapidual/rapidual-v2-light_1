-- A promo code works once per customer.
--
-- Founder decision, December 23, 2026. Each code counts by itself: using
-- WELCOME15 does not use up another code. A pickup that is canceled is deleted,
-- so its code can be used again. Orders already booked are left as they are.
--
-- The rule sits on the order row, because that is what the charge reads. The
-- app asks quote-laundry first, so a customer normally hears about a used code
-- before they book.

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
revoke all on function public.enforce_promo_once() from public, anon, authenticated;

create index if not exists orders_user_promo_idx on public.orders (user_id, promo_code) where promo_code is not null;

drop trigger if exists orders_promo_once on public.orders;
create trigger orders_promo_once
  before insert or update of promo_code, user_id on public.orders
  for each row execute function public.enforce_promo_once();
