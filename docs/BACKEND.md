# Backend

## Migration numbers

Versions come from the files in `supabase/migrations`. `scripts/migration_order.py` is the check. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it.

`scripts/retired-migration-versions.txt` is the only extra list, and it is rarely edited. A retired number is never reused. Gap checks skip it. A retired number above the highest file is not a gap. A file that uses a retired number is refused.

| Number | Where it stands |
| --- | --- |
| 0019 | Retired 2026-12-10. #35 renamed it to 0025. |
| 0021 | Retired 2026-12-11. Routing's #13. It takes a new number when it rebases. |
| 0022 | Retired 2026-12-11. Routing's #19. It takes a new number when it rebases. |
| 0023 | Retired 2026-12-10. Shop was renumbered off this slot. |
| 0029 | Retired 2026-12-11. #45's dropped duplicate. `record_backend_info` lives only in 0030. |
| 0024 | #37, live-charge duplicates. |
| 0025 | #35, laundry charge follow-ups. |
| 0026 | #42. |
| 0027 | P31-6 follow-up. |
| 0032 | #36. |
| 0033 | Retired 2026-12-11. #45 needed no 0033. |
| 0034 | #53, `0034_alert_redaction_followups`. |
| 0035 | #55, `0035_open_backend_error`. Not retired. |
| 0036 | #54, checksum ledger. sha256 of each migration file from 0013 on. |
| 0037 | B-251. |
| 0038–0039 | Reserved for Routing. |

Shop takes the next free number when its PR opens. The next free number is 0040.

### Apply mode

`--mode apply` is the default. It is the gate at deploy, along with merge order. The checkout must be contiguous from `0001` except retired numbers. Two files whose SQL is the same after comments and whitespace are removed are refused. A later file that reinstalls a function, including `protect_order_payment_fields` in 0009, 0015, and 0024, is not that refusal. Check-only refuses a pending file whose number is lower than the highest version recorded on the target. It also refuses a recorded version that has no file in this checkout. A missing file such as `0010` is a gap, and the refusal names `0010`.

`scripts/apply-migrations.sh` uses this mode. Offline check: `APPLIED_VERSIONS=0001,0002,... --check-only`.

### PR mode

`--mode pr` is for CI on a stacked or independent checkout, which does not contain every historical file. CI passes `github.event.pull_request.base.sha` and the base ref name. `--base` alone is enough: the checker resolves that ref or sha. Omitting both `--base` and `--base-ref` fails; it does not assume `origin/main`. A push that is not a pull request passes `--base origin/main` explicitly. A ref that does not resolve fails with "does not resolve". The check prints the base sha and the `origin/main` sha, and a missing ref fails closed. PR mode hashes the working tree (`git hash-object` on each file under `supabase/migrations`), so an uncommitted edit or an untracked migration file is part of the check.

New files must be numbered above every file on that base commit, with no duplicates, no retired numbers, no malformed names, and no second file whose SQL matches another after comments and whitespace are removed. Versions are the integer value of the leading digits, and the filename must use exactly four digits, so `026_x.sql` is the same version as `0026_x.sql` and is also the wrong width. A gap between the base's highest file and the PR's files is allowed only in this mode. The checker prints a warning that lists the numbers it expects from other PRs.

Once a migration has a QA GO it is frozen. PR mode fails on any modify, rename, or delete of a migration file that exists on the PR's base sha, and also on `origin/main`. It compares git blob ids and lists each offending file. That covers migrations already merged to `main` and migrations that exist only on a stacked parent. There is no hand-maintained manifest, and a future PR does not edit a list to freeze a file.

PR mode also prints one log line for each new or changed migration file: `migration-blob`, the four-digit version, the filename, and the git blob id. Both the PR base sha and `origin/main` must resolve. A missing ref fails the check.

A new migration is the next file at the end of the sequence, `supabase/migrations/NNNN_description.sql`. That PR does not edit a required-version list.

### Sibling pull requests

`scripts/migration-siblings.py` lists open pull requests and `main` through the GitHub API. It does not check those heads out. It fails a pull request only when a migration that pull request introduces or changes (its blob differs from its base branch head) uses a version whose blob is different on another open pull request or on `main`, and it names those pull requests. A copy inherited unchanged from the base is info, not a failure. `README.md` and `.gitkeep` are ignored. A mode-only change (same blob, different file mode) is info. An API error fails the job. The workflow runs on pull requests and can be started by hand. It is not a required check, because a conflict can still fail the job on a pull request that did not author it, which would block unrelated merges. There is no hourly schedule: GitHub runs a schedule only from the default branch, so it would not run until this workflow is on `main`.

Before each deploy, run:

```bash
GITHUB_TOKEN=... GITHUB_REPOSITORY=Rapidual/rapidual-v2-light_1 python3 scripts/migration-siblings.py
```

Do not set a second token variable. The command fails closed when the API call fails or an authored blob collides.

### Apply and verify the checksum ledger

From 0013 on, `scripts/apply_migs.py` records each applied file in `supabase_migrations.schema_migrations` as version, name, and statements, and records the sha256 of the raw file bytes in `private.migration_checksums`. The hash is not a column on Supabase's table. Versions before 0013 are still recorded as a version only. Hosted 0001–0012 stay as they are.

Statements are the Supabase CLI 2.72.7 split (`SplitAndTrim`): a semicolon ends a statement only outside quotes, dollar quotes, comments, parentheses, and `BEGIN ATOMIC` bodies. The stored text has trailing semicolons and surrounding whitespace removed. Empty pieces are dropped.

Before it writes, apply compares the git blob id of each version with the blob on `HEAD`, on `origin/main` when that version exists there, and on `--base` when that was passed. The comparison is by version number, so a rename plus an edit still refuses. `MIGRATIONS_DIR` does not skip it. A mismatch refuses. Two files with the same raw sha256 are also refused.

The checksum table is created before the first pending file, from the same SQL as `0036_migration_checksums.sql`. Each file then runs in its own transaction, and the `schema_migrations` and checksum rows are written in that same transaction. A failure leaves neither. The ledger is insert-only: a version that already has a row is compared, and a sha256 or statements mismatch refuses without changing `applied_at`. A file that cannot run inside a transaction, such as `CREATE INDEX CONCURRENTLY`, is refused. SQL is passed to `psql` on stdin. `--fail-on-warning` rolls that file back when the server emits a WARNING. `--to 0018` stops after 0018 and does not treat a later file as a gap.

Verify is read-only. It reads `private.migration_checksums` and reports any version from 0013 on whose stored sha256 differs from the repo file, or that has no stored sha256.

```bash
python3 scripts/apply_migs.py --fail-on-warning
python3 scripts/apply_migs.py --mode verify
```

`DATABASE_URL` is the target. It is not printed. Run the sibling command above before each deploy, then apply, then verify. The migration-order checker is unchanged: `--mode pr` against the pull request's base sha, and `--mode apply --check-only` for the deploy gate.

### Before 0017

`send-push` reads the dispatch secret from Vault through `public.push_dispatch_secret()`, which `0017_push_outbox.sql` creates. It does not read an environment variable. Do these in order. Steps 1 through 3 are one timed step: finish them within 5 minutes.

The applier refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret.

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

2. Apply 0017 through the applier. Hosted applies pass `--fail-on-warning`, so a WARNING rolls that file's transaction back.

```bash
python3 scripts/apply_migs.py --fail-on-warning --to 0017
```

3. Deploy `send-push` with the `x-push-signature` check.

4. Verify one signed dispatch. Read the status only. A 2xx status passes. Do not select the body, the headers, or the secret.

```sql
select status_code from net._http_response order by created desc limit 1;
```

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.

### Rollbacks for 0015, 0016, and 0017

These files undo only what that migration added. They are not applied by `supabase db push`.

| Rollback | How it runs | Data impact |
| --- | --- | --- |
| `supabase/rollbacks/0015_driver_tips.sql` | The file has its own `BEGIN`/`COMMIT`. Run it **without** `psql -1`. `python3 scripts/rollback-migration.py 0015` | Drops `driver_charged_tips` and the four earnings functions. Does not drop `orders.tip_charged_at` (0009 owns it) and does not replace `protect_order_payment_fields`. No rows are destroyed. Backfilled `tip_charged_at` values stay. |
| `supabase/rollbacks/0016_laundry_payment_ledger.sql` | No transaction of its own. Run it under `psql -1`. `python3 scripts/rollback-migration.py 0016` | Drops `payments.failure_reason`, `payments.finished_at`, and `orders.laundry_retry_leased_until`. Refuses, and drops nothing, when any of those columns holds a non-null value. `--force-data-loss` is the override. Restores the 0009 laundry claim functions. Leaves `private.backend_errors` (0013). |
| `supabase/rollbacks/0017_push_outbox.sql` | No transaction of its own. Run it under `psql -1`. `python3 scripts/rollback-migration.py 0017` | Drops the six `push_dispatches` retry columns and `push_dispatches_retry_idx`. Refuses when `attempt_count` is not 0 or any of the new texts or timestamps is set. `--force-data-loss` is the override. `flush-push-queue` returns to every 15 minutes. `push-dead-letters` is unscheduled. The `push_dispatches` table stays. |

`scripts/rollback-roundtrip.py` applies 0013–0018 on a scratch database, refuses 0016 and 0017 while a marker row exists, rolls 0018 back with that migration's own script, puts back the 0014 abandoned-cart index that script does not restore, then rolls 0017, 0016, and 0015. The catalog must match the pre-0015 snapshot. Re-applying 0015–0018 must match the post-0018 snapshot.
