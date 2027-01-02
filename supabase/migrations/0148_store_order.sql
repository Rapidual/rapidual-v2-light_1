-- Same-Day Stores lists Walmart, then Costco, then the rest. The list already follows chains.sort.
update public.chains set sort = 1 where id = 'walmart';
update public.chains set sort = 2 where id = 'costco';
update public.chains set sort = 3 where id = 'target';
update public.chains set sort = 4 where id = 'cvs';
update public.chains set sort = 5 where id = 'sephora';
update public.chains set sort = 6 where id = 'best_buy';
update public.chains set sort = 7 where id = 'home_depot';
update public.chains set sort = 8 where id = 'dicks';
