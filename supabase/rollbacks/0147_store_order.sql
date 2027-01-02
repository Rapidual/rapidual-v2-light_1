-- Undoes 0147. Target is first again, and Walmart and Costco go back to 20 and 21.
update public.chains set sort = 1 where id = 'target';
update public.chains set sort = 2 where id = 'cvs';
update public.chains set sort = 3 where id = 'sephora';
update public.chains set sort = 4 where id = 'best_buy';
update public.chains set sort = 5 where id = 'home_depot';
update public.chains set sort = 6 where id = 'dicks';
update public.chains set sort = 20 where id = 'walmart';
update public.chains set sort = 21 where id = 'costco';
