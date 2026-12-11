-- Drops the info-row writer. private.backend_errors stays. 0013 owns it.

drop function if exists public.record_backend_info(text, text, jsonb);
