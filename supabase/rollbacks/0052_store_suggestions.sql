-- Rollback for 0052. Every store request is deleted. Export them first if you want them:
--   select l.name, l.status, count(s.id) from public.store_leads l left join public.store_suggestions s using (key) group by l.key;
drop function if exists public.set_store_request(text, text);
drop function if exists public.store_requests(boolean);
drop function if exists public.suggest_store(text, text, text);
drop function if exists private.store_key(text);
drop table if exists public.store_suggestions;
drop table if exists public.store_leads;
