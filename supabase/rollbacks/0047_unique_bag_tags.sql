-- Rollback for 0047. New orders go back to a tag from the first 8 characters of
-- the order id, which can collide. Tags already issued keep working. A bag
-- added later to one of those orders gets a tag that doesn't match the others.
drop trigger if exists bags_assign_tag on public.bags;
drop function if exists public.assign_bag_tag();
create or replace function public.bag_tag_id(p_order uuid, p_seq int) returns text
language sql immutable security invoker as $$
  select 'RPL-' || upper(substr(replace(p_order::text, '-', ''), 1, 8)) || '-B' || p_seq::text
$$;
grant execute on function public.bag_tag_id(uuid, int) to public, anon, authenticated, service_role;
drop function if exists private.random_bag_code();
drop table if exists private.bag_codes;
