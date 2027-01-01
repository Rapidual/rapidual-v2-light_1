-- Rolls back 0094. An app that asks after this gets no answer, and shows no big stores.
drop function if exists public.set_big_store(text, boolean);
drop function if exists public.big_stores();
delete from public.app_settings where key = 'big_stores';
