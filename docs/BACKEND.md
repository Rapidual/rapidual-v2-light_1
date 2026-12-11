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
| 0032–0035 | Reserved. #36, #45, the #42 follow-up, and the #35 follow-up. Not reused here. |
| 0036 | Checksum ledger. sha256 of each migration file from 0013 on. |

Shop takes the next free number when its PR opens. 0036 is the next free number after those reservations.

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

Before it writes, apply checks the file's sha256 against the frozen git blob on `HEAD`, on `origin/main` when the file exists there, and on `--base` when that was passed. A mismatch refuses. The same blob freeze as PR mode, compared as sha256 of the bytes.

Verify is read-only. It reads `private.migration_checksums` and reports any version from 0013 on whose stored sha256 differs from the repo file, or that has no stored sha256.

```bash
python3 scripts/apply_migs.py --mode apply
python3 scripts/apply_migs.py --mode verify
```

`DATABASE_URL` is the target. It is not printed. Run the sibling command above before each deploy, then apply, then verify. The migration-order checker is unchanged: `--mode pr` against the pull request's base sha, and `--mode apply --check-only` for the deploy gate.

### Before 0017

Do these in order. Do not apply `0017_push_outbox.sql` until the last one has passed. The applier refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret.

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

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.
