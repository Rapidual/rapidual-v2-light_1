# Apply

0013 is already applied before this sequence. 0016 is applied before 0017. 0025 is applied after 0017.

## Before 0017

Do these in order. Do not apply `0017_push_outbox.sql` until the last one has passed. `scripts/apply_migs.py` refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret.

1. Deploy `send-push` with the `x-push-signature` check.
2. Create the Vault secret `push_dispatch_secret`. Its value is the `PUSH_DISPATCH` secret. Read that value from the environment or a secrets file. Do not echo it and do not log it. With the value alone in `$PUSH_DISPATCH_FILE`:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
\set v `cat "$PUSH_DISPATCH_FILE"`
select vault.create_secret(:'v', 'push_dispatch_secret');
SQL
```

3. Confirm the name, and nothing else:

```sql
select count(*) from vault.secrets where name = 'push_dispatch_secret';
```

The count is 1.

4. Apply 0017.
