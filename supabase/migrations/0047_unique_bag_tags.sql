-- Bag tags that cannot collide.
--
-- A tag was RPL- plus the first 8 characters of the order id. Two orders can
-- share those 8, and bags.tag_id is unique, so the second order failed to book.
-- A customer could also insert a bag row with any tag they liked.
--
-- Each order now gets one random code from private.bag_codes. The unique
-- constraint there is the collision check: a taken code is skipped and another
-- is drawn. Codes stay in the table after an order is deleted, so a tag that
-- was printed once never means a different order.
--
-- Tags already issued do not change.

create table if not exists private.bag_codes (
  code text primary key check (code ~ '^[0-9A-Z]{8}$'),
  order_id uuid unique references public.orders (id) on delete set null,
  created_at timestamptz not null default now()
);
revoke all on table private.bag_codes from public, anon, authenticated;

-- Reserve every code in use. An order keeps its own, so bags added later match.
insert into private.bag_codes (code, order_id)
select distinct on (b.order_id) substring(b.tag_id from '^RPL-([0-9A-Z]{8})-B[0-9]+$'), b.order_id
from public.bags b
where b.tag_id ~ '^RPL-[0-9A-Z]{8}-B[0-9]+$'
order by b.order_id, b.seq
on conflict do nothing;

/* 31 letters and digits. No 0, 1, I, L or O, because drivers type these when a
   tag won't scan. That is about 850 billion codes. */
create or replace function private.random_bag_code()
returns text
language sql
volatile
set search_path = pg_catalog
as $$
  select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', get_byte(r.bytes, i) % 31 + 1, 1), '' order by i)
  from (select sha256(convert_to(gen_random_uuid()::text, 'UTF8')) as bytes) r, generate_series(0, 7) i
$$;

create or replace function public.bag_tag_id(p_order uuid, p_seq int)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  for attempt in 1..20 loop
    select c.code into v_code from private.bag_codes c where c.order_id = p_order;
    if v_code is not null then
      return 'RPL-' || v_code || '-B' || p_seq::text;
    end if;
    -- Nothing is inserted when the code is taken, or when another booking step
    -- just gave this order one. The next pass reads it or draws again.
    insert into private.bag_codes (code, order_id)
    values (private.random_bag_code(), p_order)
    on conflict do nothing;
  end loop;
  raise exception 'Could not make a bag tag for this order';
end;
$$;
revoke all on function private.random_bag_code() from public, anon, authenticated;
revoke all on function public.bag_tag_id(uuid, int) from public, anon, authenticated;

-- Every new bag gets its tag here, whatever the insert asked for.
create or replace function public.assign_bag_tag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.tag_id := public.bag_tag_id(new.order_id, new.seq);
  return new;
end;
$$;
revoke all on function public.assign_bag_tag() from public, anon, authenticated;

drop trigger if exists bags_assign_tag on public.bags;
create trigger bags_assign_tag
  before insert on public.bags
  for each row execute function public.assign_bag_tag();
