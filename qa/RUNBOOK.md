# Apply

0013 is already applied before this sequence. 0016 is applied before 0017. 0025 is applied after 0017.

## Before 0017

`send-push` reads the dispatch secret from Vault through `public.push_dispatch_secret()`, which `0017_push_outbox.sql` creates. It does not read an environment variable. Do these in order. Steps 1 through 3 are one timed step: finish them within 5 minutes.

`scripts/apply_migs.py` refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret.

1. Create the Vault secret `push_dispatch_secret`. Its value is the `PUSH_DISPATCH` secret. Read that value from the environment or a secrets file. Do not echo it and do not log it. With the value alone in `$PUSH_DISPATCH_FILE`:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
\set v `cat "$PUSH_DISPATCH_FILE"`
select vault.create_secret(:'v', 'push_dispatch_secret');
SQL
```

Confirm the name, and nothing else:

```sql
select count(*) from vault.secrets where name = 'push_dispatch_secret';
```

The count is 1.

2. Apply 0017 through the applier. A WARNING rolls that file's transaction back.

```bash
python3 scripts/apply_migs.py --fail-on-warning --to 0017
```

3. Deploy `send-push` with the `x-push-signature` check.

4. Verify one signed dispatch. Read the status only. A 2xx status passes. Do not select the body, the headers, or the secret.

```sql
select status_code from net._http_response order by created desc limit 1;
```
