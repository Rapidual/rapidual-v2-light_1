-- 0151: Route pay stays off for a driver until real rates have started, even if someone turns the switch on first.
-- Without this, a driver saw their stops and $0.00, and their tips went missing. Until then they see their tips, as they do today.

create or replace function public.driver_pay()
returns boolean language sql stable security definer set search_path = public
as $$
  select private.switch_on('driver_pay', auth.uid()) and (private.pay_rule(private.oc_now()::date)).id is not null
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver)
$$;
