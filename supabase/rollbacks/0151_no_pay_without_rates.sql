-- Undoes 0151. The switch alone turns route pay on again.

create or replace function public.driver_pay()
returns boolean language sql stable security definer set search_path = public
as $$ select private.switch_on('driver_pay', auth.uid()) and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver) $$;
