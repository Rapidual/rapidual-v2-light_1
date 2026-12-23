# Apply

The full sequence, gates, and evidence list are in `docs/BACKEND.md`, "Hosted apply runbook". This page is the 0017 step only.

The hosted ledger ends at 0012. 0013, 0014, 0015, and 0016 are applied first, in that order. 0017 follows with the steps below, then 0018. 0025 and later are a separate apply.

## Before 0017

`send-push` verifies `x-push-signature` with the Vault secret it reads through `public.push_dispatch_secret()`, which `0017_push_outbox.sql` creates. Nothing reads `PUSH_DISPATCH`. Do these in order. Steps 2 through 4 finish within 5 minutes: `0017` dead-letters a 4xx at once (`408` and `429` stay retryable), so a push that has not yet received a 4xx stays recoverable.

`scripts/apply_migs.py` refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret. `postgres` can execute `vault.create_secret` and cannot insert into `vault.secrets`.

1. Create `push_dispatch_secret` from a fresh random value. The shell does not expand the value; psql reads the file into `\set`. Do not echo it. Shred the file when the call returns.

```bash
secret_file=$(mktemp)
chmod 600 "$secret_file"
openssl rand -hex 32 > "$secret_file"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
\set v \`cat "$secret_file"\`
select vault.create_secret(:'v', 'push_dispatch_secret');
SQL
shred -u "$secret_file"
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

3. Deploy `send-push` from a commit that contains #28, the new `send-push` and `0017`. Do not deploy that function from #36, `main`, or `release/build-6`.

4. A signed probe with an empty body returns 400 by design. Send a real push to the smoke consumer account. Before and after, count 2xx status codes only:

```sql
select count(*) from net._http_response where status_code >= 200 and status_code < 300;
```

The count rises. Do not select the body, the headers, or the secret.
