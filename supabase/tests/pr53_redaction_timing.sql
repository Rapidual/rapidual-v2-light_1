-- 64 KB stays under a second. The per-character scan does not.
begin;
select plan(1);

do $$
declare
  v_started timestamptz := clock_timestamp();
  v_elapsed interval;
begin
  perform private.redact_text(repeat('1 ', 32000));
  perform private.redact_text(repeat('+1 ', 20000));
  perform private.redact_text(repeat('a', 64000));
  v_elapsed := clock_timestamp() - v_started;
  create temp table redaction_elapsed(elapsed interval);
  insert into redaction_elapsed values (v_elapsed);
end;
$$;

select ok((select elapsed < interval '1 second' from redaction_elapsed), '64KB redaction finishes in under 1 second');
select * from finish();
rollback;
