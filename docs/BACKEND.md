# Backend

## Migration numbers

Versions come from the files in `supabase/migrations`. `scripts/migration_order.py` is the check. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it.

`scripts/retired-migration-versions.txt` is the only extra list, and it is rarely edited. A retired number is never reused. Gap checks skip it. A retired number above the highest file is not a gap. A file that uses a retired number is refused.

| Number | Where it stands |
| --- | --- |
| 0013 | #31, charge mismatches. |
| 0014 | #32, cart checkout attempt. |
| 0015 | #25, driver tips and the payment-field guard. |
| 0016 | #27, laundry payment ledger. |
| 0017 | #28, push outbox. |
| 0018 | #36, abandoned-cart sweep. |
| 0019 | Retired 2026-12-10. #35 renamed it to 0025. |
| 0020 | #17, stop coordinate source. |
| 0021 | Retired 2026-12-11. Routing's #13. It takes a new number when it rebases. |
| 0022 | Retired 2026-12-11. Routing's #19. It takes a new number when it rebases. |
| 0023 | Retired 2026-12-10. Shop was renumbered off this slot. |
| 0029 | Retired 2026-12-11. #45's dropped duplicate. `record_backend_info` lives only in 0030. |
| 0024 | #37, live-charge duplicates. |
| 0025 | #35, laundry charge follow-ups. |
| 0026 | #42, backend error alerts. |
| 0027 | #45, reopen a requeued mismatch. |
| 0028 | #45, lease predicate. |
| 0030 | #35, `record_backend_info`. |
| 0031 | #42, alert redaction. |
| 0032 | #36. |
| 0033 | Retired 2026-12-11. #45 needed no 0033. |
| 0034 | #53, `0034_alert_redaction_followups`. |
| 0035 | #55, `0035_open_backend_error`. Not retired. |
| 0036 | #54, checksum ledger. sha256 of each migration file from 0013 on. |
| 0037 | #57, B-251. |
| 0038 | #62, B-277. Its own PR names the file 0040. Renamed here, B-299. |
| 0039 | #72, B-280, public view guard. |
| 0040 | #73, B-300, B-298, B-301, append-only custody and loyalty. |
| 0041 | #80, driver shifts. |
| 0042 | #82, route distances. |
| 0043 | #85, service days. |
| 0044 | #89, problem reports. |
| 0045 | #92, closed dates. |
| 0046 | Drivers and WashHQ read orders through `staff_orders()`, never the table. |
| 0047 | Bag tags from a random, collision-checked code. |
| 0048 | A promo code works once per customer. |
| 0049 | One-time pickup days for a route, starting with Newport Beach on December 31. |
| 0050 | Become a driver: applications, photos, and admin review. Closed until switched on. |
| 0051 | Driver checks: Checkr background and driving record, admin-only photos, renewals, reminders. Off until switched on. |
| 0052 | Suggest a store: one lead per store, one vote per person, read by admins. |
| 0053 | Marketplace: partners, stores, hours, products, review, and search. Off until switched on. |
| 0054 | Several pickup weekdays per route, set by an admin. |
| 0055 | On-demand: jobs, the state machine, areas, and prices. Off. |
| 0056 | On-demand: where online drivers are now. Shifts can pass midnight. |
| 0057 | On-demand: one offer at a time, one winner. No driver gets an offer until it's allowed. |
| 0058 | On-demand: card holds, the charge after the count, and giving holds back. |
| 0059 | On-demand: the driver's trip in hand, and "no bags at the door". |
| 0060 | Admin numbers from real data, the on-demand board, and its switches. |
| 0061 | Which laundry updates each person wants on their phone. `send-push` reads it. |
| 0062 | Bag count reports, the admin's decision, and the refund. Written before Stripe is asked. |
| 0063 | Driver earnings, one row each, and weekly payouts through Stripe Connect. Off. |
| 0064 | Store orders. A card hold, each store's answer, a charge for what's coming, and refunds. Off, and no ZIP can check out until its sales tax rate is set. |
| 0065 | The store's side: applying (off), days off, and alerts about orders and reviews. A partner with nobody left on it is paused. |
| 0066 | What stores have earned after our commission, refunds that say whose fault it was, and weekly payouts through Stripe Connect. Off. |
| 0067 | Store orders on a driver's route: a stop at each store, then the door, assigned together, with who fits best. Ordering hours. |
| 0068 | Product photos: a public bucket each store can only add to, and a file upload that keeps photos added by hand. |
| 0069 | Best sellers for one store: paid orders, less refunds. |
| 0070 | Customers rate a store after delivery. The store sees its average and the words, with no name. |
| 0071 | Routing plans: per-stop ETAs and miles. Insertion ranking stays off. |
| 0072 | ETA learning: arrival time, samples, and the learned service and drive model. |
| 0073 | Multi-driver dispatch results. Intake default 80 bags. Stops are not rewritten. |
| 0074 | Arrival and departure recording. One write path. Arrival stays nullable. |
| 0075 | Per-route miles saved and CO2 versus separate laundry and store trips. Customer miles stay unpublished while WashHQ is a placeholder. |
| 0076 | Mapbox Matrix cache and monthly element cap. Routing falls back when the cap is reached. |
| 0077 | Live ETA quote coverage and scheduled windows. The quote switch stays off. |
| 0078 | Ops alerts: late stops, a stuck driver, failed payments, and refund mismatches, written to the admin Reports feed. Applies after 0077. Automatic scanning stays off. |
| 0079 | Retired 2026-12-24. Routing reserved this slot and no migration uses it. |
| 0080 | A cart retry finds its first order. It compared the route the app didn't send with the one the server filled in. |
| 0081 | `on_demand_rules()`: the waits and limits a customer reads come from the settings that enforce them. Two notifications stop promising times we don't control. |
| 0082 | Drive mode: a driver reads their own planned order and arrival times, and can be offered several stops as one card. `drive_routing` has both switches, off. |
| 0083 | The admin console: today on a map, each day's numbers, laundry orders with refunds for any reason, and pausing a driver. `admin_console`, off. |
| 0084 | Retired 2026-12-25. #166 moved Stripe refunds to 0090. |
| 0085 | Retired 2026-12-25. #158 closed; the cart retry fix landed as 0080. |
| 0086 | Local stores: favorites, swaps the customer opts into, and where the driver is once their door is next. `shop_plus`, off. |
| 0087 | Arrival times on laundry orders, a message at each step, and credit for bringing a friend. `delight` and `referrals`, off. |
| 0088 | When laundry isn't right: a free rewash, a full refund, or up to $100 for damage, plus what WashHQ needs for them. `laundry_care`, off. |
| 0089 | Status pushes skip an order whose customer deleted their account, instead of recording an error in Ops. |
| 0090 | Stripe refunds on laundry, cart, and store orders. Cumulative cents and refund status come from the charge. |
| 0091 | Customers see an arrival time only when it came from Mapbox drive times, never from the engine's straight-line fallback. |
| 0092 | Feedback from testers, from any screen, signed in or not. On the admin's Reports tab, in their notifications, and by email. Off. |
| 0093 | Marketplace: "comes today" from real hours, things in stock nearby, what shoppers couldn't find, a store's week, stock by barcode, and gift notes. Part of `shop_plus`, off. |
| 0094 | Which big stores' names may show in the app. Nobody, until an admin approves one in Admin, Stores. |
| 0095 | Removing a saved address, unless an order is still using it. |
| 0096 | Carbon telemetry: co-routed miles versus solo-trip miles per order, with customer and platform rollups. `routing_carbon_telemetry` stays off. Customer miles stay unpublished while WashHQ is a placeholder. |
| 0101 | Checkout integrity: server ladder and catalog prices, atomic promo redemption, and checkout idempotency. `checkout_integrity`, off. |
| 0102 | Founder ops KPIs and a daily digest from real orders, stops, searches, reports, and SLA rows. `founder_ops`, off. Automatic digest stays off. |
| 0103 | Local OC retailer ops: admin onboarding, CSV and barcode ingest, holiday hours, out-of-stock answers, and per-store settlement statements. `retailer_ops`, off. |
| 0104 | Launch security: store-order stop reads, deletion of leftover street and job pins, a 60-day search purge, and Edge Function rate limits. `edge_rate_limit` starts on. |
| 0105 | Hold, capture, partial capture, and refund guardrails, the 48-hour rewash and full-refund window, a retried failed refund, refunds on an on-demand difference charge, and the $100 damage cap. `payment_lifecycle`, off. |
| 0106 | Payment Guard: promo, card-failure, and duplicate-order limits, plus a stale-hold release. `payment_guard`, off. Numbers 0097 to 0100 stay reserved. |
| 0107 | Turns on row security for the private payment tables that 0105 and 0106 create after 0104. |
| 0110 | Retailer catalog sync for Shopify, Square, and CSV. `retailer_catalog_sync`, off. |
| 0111 | Growth, referrals, and 48-hour claims. |
| 0112 | WashHQ plant station and per-bag tracking. |
| 0113 | Driver onboarding and California Prop 22 compliance. |
| 0114 | Real-data unit economics and investor metrics. |
| 0115 | Customer notifications and live communications: preferences, device tokens, an idempotent outbox, and delivery receipts. `comms_engine`, off. |
| 0116 | Recurring laundry subscriptions, prepaid bag bundles, B2B commercial accounts, and pickup drafts. `recurring_subscriptions`, off. |
| 0118 | Shareable tracking links: hashed tokens that expire and can be ended, a limit on each link, and one rating per link. `public_tracking_links`, off. |
| 0138 | Deleting an account also clears what 0105 to 0117 added: claims, reviews, referrals, credits, subscriptions, and driver documents. Prop 22 amounts stay, without the name. |
| 0139 | What two lines of work got wrong only together: links end with the account, a store order being bought isn't late, one message goes once, and a local store's tools can't answer an order we buy. |
| 0140 | Tips from a tracking link, on the giver's own card: one for each delivery, all of it on the driver's ledger. Finished stops and their tips stay on a driver's earnings after 48 hours. [tracking-links.md](tracking-links.md). `public_tracking_links`, off. |
| 0141 | The switches, in Admin: what each one does and needs, who changed it, and a server that won't turn on one that isn't ready. Whether miles are being measured, for the website. |
| 0142 | No laundry care in the Shop. The importer refuses it by name and by category, nothing like it can be put on sale, and anything on sale comes off. Dish soap and dishwasher packs are fine. |
| 0143 | When the map service doesn't answer, a shared trip's miles can be an estimate, with its own status. It's never in a total of measured miles, and it's replaced once the day is measured. |
| 0144 | Fewer bags at the door than booked: the tags nobody scanned come off, so the order moves along and the return can finish. No bags at all: the customer is told, with `order_updates`. |
| 0145 | Alerts that aren't set up are off: one note a day saying what's missing, already marked as seen, in place of an error every run. |
| 0147 | A bag WashHQ can't find comes off the order into `missing_bags`, so the rest are counted, washed, and brought back. The customer and Ops are told. Staff close it as found or lost. |
| 0150 | Codes printed on the hampers, like `RPD 4K7Q 9M`. Scanning one at pickup puts it on a bag, either code finds that bag, and delivery frees it. Load the printed codes with `select public.add_hampers(array['RPD 4K7Q 9M', ...]);`. Until the list has one, any code in the right shape is taken. |
| 0151 | A driver sees route pay only once saved rates have started. The switch alone shows tips, as before. |

The PRs above from #62 on carry numbers two higher in their own branches. The second release branch holds the final numbers, and that is the branch to merge. Numbers 0071 to 0079 belong to the routing engine. `scripts/reserved-migration-versions.txt` says who holds the rest.

### Apply mode

`--mode apply` is the default. It is the gate at deploy, along with merge order. The checkout must be contiguous from `0001` except retired numbers. Two files whose SQL is the same after comments and whitespace are removed are refused. A later file that reinstalls a function, including `protect_order_payment_fields` in 0009, 0015, and 0024, is not that refusal. Check-only refuses a pending file whose number is lower than the highest version recorded on the target. It also refuses a recorded version that has no file in this checkout. A missing file such as `0010` is a gap, and the refusal names `0010`.

`scripts/apply-migrations.sh` uses this mode. Offline check: `APPLIED_VERSIONS=0001,0002,... --check-only`.

### PR mode

`--mode pr` is for CI on a stacked or independent checkout, which does not contain every historical file. CI passes `github.event.pull_request.base.sha` and the base ref name. `--base` alone is enough: the checker resolves that ref or sha. Omitting both `--base` and `--base-ref` fails; it does not assume `origin/main`. A push that is not a pull request passes `--base origin/main` explicitly. A ref that does not resolve fails with "does not resolve". The check prints the base sha and the `origin/main` sha, and a missing ref fails closed. PR mode hashes the working tree (`git hash-object` on each file under `supabase/migrations`), so an uncommitted edit or an untracked migration file is part of the check.

New files must be numbered above every file on that base commit, with no duplicates, no retired numbers, no malformed names, and no second file whose SQL matches another after comments and whitespace are removed. A new file may fill a reserved hole below that top when the base or this checkout still lists the number in `scripts/reserved-migration-versions.txt`. Versions are the integer value of the leading digits, and the filename must use exactly four digits, so `026_x.sql` is the same version as `0026_x.sql` and is also the wrong width. A gap between the base's highest file and the PR's files is a refusal in this mode too. Retired numbers are not gaps. The checker exits 1 and names the missing numbers.

Once a migration has a QA GO it is frozen. PR mode fails on any modify, rename, or delete of a migration file that exists on the PR's base sha, and also on `origin/main`. It compares git blob ids and lists each offending file. That covers migrations already merged to `main` and migrations that exist only on a stacked parent. There is no hand-maintained manifest, and a future PR does not edit a list to freeze a file.

PR mode also prints one log line for each new or changed migration file: `migration-blob`, the four-digit version, the filename, and the git blob id. Both the PR base sha and `origin/main` must resolve. A missing ref fails the check.

A new migration is the next file at the end of the sequence, `supabase/migrations/NNNN_description.sql`. That PR does not edit a required-version list.

### Sibling pull requests

`scripts/migration-siblings.py` asks GitHub once for the open pull requests, downloads their commits with git, and compares them with `main`. It does not check those heads out. It fails a pull request only when a migration that pull request introduces or changes (its blob differs from its base branch head) uses a version whose blob is different on another open pull request or on `main`, and it names those pull requests. A copy inherited unchanged from the base is info, not a failure. `README.md` and `.gitkeep` are ignored. A mode-only change (same blob, different file mode) is info. An API error fails the job. The workflow runs on pull requests and can be started by hand. It is not a required check, because a conflict can still fail the job on a pull request that did not author it, which would block unrelated merges. There is no hourly schedule: GitHub runs a schedule only from the default branch, so it would not run until this workflow is on `main`.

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

### Rehearsal

`scripts/release-rehearsal.py` starts from a database with 0001–0012 recorded and runs the real files through the real applier: 0017 is refused without the Vault secret, `--to 0018` stops at 0018, the rest applies through the newest file, verify agrees, and a broken file rolls back whole. CI runs it on the release branch.

### Before 0017

`send-push` verifies `x-push-signature` with the Vault secret it reads through `public.push_dispatch_secret()`, which `0017_push_outbox.sql` creates. Nothing reads `PUSH_DISPATCH`. Do these in order. Steps 2 through 4 finish within 5 minutes: `0017` dead-letters a 4xx at once (`408` and `429` stay retryable), so a push that has not yet received a 4xx stays recoverable.

The applier refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret. `postgres` can execute `vault.create_secret` and cannot insert into `vault.secrets`.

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

2. Apply 0017 through the applier. Hosted applies pass `--fail-on-warning`, so a WARNING rolls that file's transaction back.

```bash
python3 scripts/apply_migs.py --fail-on-warning --to 0017
```

3. Deploy `send-push` from a commit that contains #28, the new `send-push` and `0017`. Do not deploy that function from #36, `main`, or `release/build-6`.

4. A signed probe with an empty body returns 400 by design. Send a real push to the smoke consumer account. Before and after, count 2xx status codes only:

```sql
select count(*) from net._http_response where status_code >= 200 and status_code < 300;
```

The count rises. Do not select the body, the headers, or the secret.

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.

## Hosted apply runbook: migrations 0013-0018

Backend runs every hosted command. QA reads the saved evidence. Evidence files hold booleans, counts, hashes, and sizes. A secret value is never printed, logged, committed, or pasted.

### Gates before T-0

The deploy checkout must hold every file from 0013 through 0018. #40, #54, and #28 on their own do not: that tree has 0013, 0015, 0016, and 0017, and the applier stops with `migration files have a gap: 0014`. These are needed, and a later branch carries the earlier ones:

| PR | Brings | Already contains |
| --- | --- | --- |
| #54 | the applier, the ledger, 0015, 0020, 0024, 0036 | #17, #25, #37, #40 |
| #28 | 0013, 0016, 0017, the signature-verifying `send-push` | #27, #31 |
| #36 | 0014, 0018, 0032 | #31, #32 |

#### Why they land as one release branch

These PRs cannot be merged into a shared base one at a time. PR mode refuses a new file that is numbered below the base's highest file. #40 already holds 0024 and #54 holds 0036, so after either one lands, #28 is refused with `0013 is not above every migration on the base`. The same rule refuses 0036 on top of 0024, which is why the `pgtap` job is red on #54 by itself. Both refusals are correct. Do not weaken the check, and do not renumber to get past it.

Merge the branches forward into one release branch whose base is `main`. `main` ends at 0005 and the release branch adds 0006 through 0037 with only retired numbers missing, so PR mode accepts it. #62 and the two files after it follow once #62 is renamed to 0038.

Record the deploy SHA and show that it contains all three:

```bash
for sha in <sha-of-54> <sha-of-28> <sha-of-36>; do
  git merge-base --is-ancestor "$sha" <deploy-sha> || echo "missing $sha"
done
APPLIED_VERSIONS=0001,0002,0003,0004,0005,0006,0007,0008,0009,0010,0011,0012 \
  python3 scripts/apply_migs.py --mode apply --check-only --to 0018
```

No `missing` line, and the second command lists 0013 through 0018 and nothing else, is the pass. #54's `send-push` source is still the old one, so check the deploy tree too: `grep -c x-push-signature supabase/functions/send-push/index.ts` is not 0. Do not deploy `send-push` from #36, `main`, or `release/build-6`. Those trees still send `x-push-secret`.

`supabase/functions/README.md` lines 12 and 28 describe the current check: `x-push-signature` against the Vault secret read through `public.push_dispatch_secret()` (0017).

B-299: migration numbers are contiguous and assigned in merge order. A filename-only renumber that keeps the same blob is accepted. #62's `0040` becomes `0038`, then B-280's `0041` becomes `0039` and B-300's `0042` becomes `0040`. `0033` is retired.

Frozen blobs, `git hash-object` of the file that will be applied:

| file | blob |
| --- | --- |
| `0013_stripe_charge_rejects.sql` | `486f8fe9fb21edf7e5f7f366ad1c4caf7fa8a696` |
| `0014_cart_checkout_attempt.sql` | `3b355927ae7bb580be751ef321c472bd710ad6b6` |
| `0015_driver_tips.sql` | `e315456a9b6f80d0dcb8304e20ff46974757dfd6` |
| `0016_laundry_payment_ledger.sql` | `19ba0ba647c37119785c6837a0251353b837f2ea` |
| `0017_push_outbox.sql` | `95fb8b6f9fc8ae8b3a923673545ac03164d3f6af` |
| `0018_sweep_abandoned_carts.sql` | `ea5b1638386f9d7e266ecc6cd1aec81a5bb274f6` |

Any difference, or any extra file numbered 0013 through 0018, is a stop.

The restore point is a logical dump that is test-restored and diffed clean, with the negative controls detected. That proof exists for a local seeded source. The hosted dump is still run on the day, and the first migration starts within 30 minutes of that dump finishing. There is no tested procedure that restores the dump into hosted.

### How the applier actually runs a file

`python3 scripts/apply_migs.py --fail-on-warning --to 0018` applies each pending file up to 0018. One invocation walks the pending files in order. To stop after a single version, pass `--to` as that version.

Each file is one transaction. The applier writes `BEGIN`, the file bytes, the `schema_migrations` insert, and the checksum insert on psql's stdin, then `COMMIT`. It does not pass `--single-transaction` / `psql -1`. A statement error closes the session without `COMMIT`, so the objects and the ledger rows are both absent. A file that cannot run inside a transaction, such as `CREATE INDEX CONCURRENTLY`, is refused before psql starts.

psql's stderr is captured and printed. `--fail-on-warning` rolls that file's transaction back and exits non-zero when the server emits `WARNING`. Hosted applies pass the flag. Without the flag, a `WARNING` is still printed and the file commits. `NOTICE` lines are printed and do not fail the file.

The ledger rows for 0013 through 0018 are written only by this applier.

### Apply-day order

1. Create `push_dispatch_secret` from a fresh random value. `openssl rand -hex 32` goes into a mode-600 file. psql reads that file into `\set` or `\bind` and calls `vault.create_secret`. `postgres` can execute that function and cannot insert into `vault.secrets`. The value is not echoed. Shred the file when the call returns. Confirm with `select count(*) from vault.secrets where name = 'push_dispatch_secret'`. The count is 1. A length check is a boolean (`length(decrypted_secret) >= 32`), not the value.
2. Apply 0017. The applier refuses 0017 when that name is absent. The check is `count(*)` by name.
3. Deploy `send-push` from the recorded SHA that contains #28.
4. An empty signed body returns 400 by design. Send one real push to the smoke consumer account. The count of rows in `net._http_response` with `status_code` from 200 through 299 rises. Read status codes only.

Steps 2 through 4 finish within 5 minutes. `0017` dead-letters a 4xx at once (`408` and `429` stay retryable), so a push that has not yet received a 4xx stays recoverable. The secret exists before 0017, because `post_push_http` returns null when the Vault row is missing.

The other files use the same applier, one ceiling at a time: `--fail-on-warning --to 0013`, then `0014`, `0015`, `0016`, then steps 2 through 4, then `--to 0018`.

### Read-only checks

Fixed query files go through the read-only guard. Do not run ad hoc SQL. The guard refuses whole-row references and the vault, private, auth, net, and supabase_functions schemas except the reviewed column lists. Two limits stay open: `select *` on a public view is allowed even if that view reads a secret column, and public columns such as `apple_refresh_tokens.refresh_token`, `push_tokens.token`, and `orders.laundry_charge_token` are not on the deny list. Neither is a reason to run an ad hoc query.

`r2f` is an aggregate count of recent `net._http_response` rows. A higher 2xx count means recent pg_net calls returned 2xx. It does not by itself prove that each cron job reached its own function.

### After 0018

0026 schedules `dispatch-backend-alerts`. It is not part of this apply. When it is applied later, configure alert dispatch in the same window: until then the job keeps an open `alert_dispatch is not configured` row, and `check-backend-errors` fails on it.

The cron set is the six jobs from 0013, 0017, and 0018, each name once. The ledger lists 0013 through 0018 with sha256, and nothing else from this apply. Orders, retail orders, and payments counts match the pre-apply counts plus real traffic only.

### Stop and roll back

Stop when a gate is open, a blob differs, the applier exits non-zero, or a log contains `WARNING` under `--fail-on-warning`. A failed file leaves no objects and no ledger row.

Rollback files run newest first. `0015_driver_tips.sql` has its own `BEGIN`/`COMMIT` and is not run under `psql -1`. `0016` and `0017` have no transaction of their own and run under `psql -1`. A rollback that would drop a non-null value written into a column it added refuses, unless `--force-data-loss` is passed. These rollbacks do not delete `orders` or `payments` rows. `0015` does not drop `tip_charged_at`. The logical dump is the data restore point, and restoring it into hosted is a separate CTO decision.

### Evidence

Save the read-only check output, the dump sha256 and size, each applier log, the signed-probe status code (400 for the empty body), the before-and-after 2xx counts, the deploy SHA and the ancestry check, the cron list, and a one-line timeline. No secret values.

### Rollbacks for 0015, 0016, and 0017

These files undo only what that migration added. They do not delete `orders` or `payments` rows. They are not applied by `supabase db push`.

For 0017, deploy the previous `send-push` (the `x-push-secret` function) before the SQL drops `push_dispatch_secret` and the signature version of `post_push_http`. The restored SQL function is the 0012 contract that function calls.

| Rollback | How it runs | Data impact |
| --- | --- | --- |
| `supabase/rollbacks/0015_driver_tips.sql` | The file has its own `BEGIN`/`COMMIT`. Run it without `psql -1`. `python3 scripts/rollback-migration.py 0015` | Drops `driver_charged_tips` and the four earnings functions. Does not drop `orders.tip_charged_at`. No booking or payment row is deleted. |
| `supabase/rollbacks/0016_laundry_payment_ledger.sql` | No transaction of its own. Run it under `psql -1`. `python3 scripts/rollback-migration.py 0016` | Drops three columns. Refuses, and drops nothing, when any of them is non-null. Does not delete `orders` or `payments` rows. |
| `supabase/rollbacks/0017_push_outbox.sql` | Deploy the previous `send-push` first. Then run the file under `psql -1`. `python3 scripts/rollback-migration.py 0017 --previous-edge-deployed` | Drops the retry columns. Refuses when those columns hold a written value. Does not delete `push_dispatches` rows. |

`scripts/rollback-migration.py` also removes the version from `supabase_migrations.schema_migrations` and `private.migration_checksums`. The applier skips a recorded version, so a rollback run with plain `psql` has to be followed by those two deletes before a fixed file can be applied.

`scripts/rollback-roundtrip.py` applies 0013–0018, rolls back, re-applies, and diffs the catalog: columns, indexes, constraints, function bodies, triggers, comments, RLS flags, policies, view options, table, column, and function grants, and cron jobs. `orders` and `payments` counts are unchanged.

`scripts/rollback-roundtrip.py` applies 0013–0018, rolls back, re-applies, and diffs the schema. `orders` and `payments` counts are unchanged.
## Stripe webhook mismatches (0013)

`0013_stripe_charge_rejects` owns `private.backend_errors` and `public.record_backend_error`. Apply that migration before deploying `stripe-webhook`. If the migration is not there, the webhook returns HTTP 500 with `migration 0013_stripe_charge_rejects is not applied`.

A mismatch is `stripe_events.status = 'mismatch'`, not `processed`. Replay it with the service-role RPC, not a manual update:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

The function records the operator on an acknowledged audit row and sets the event to `failed` so Stripe's next delivery can be claimed. It does not acknowledge the mismatch row. A settling replay does. See `qa/RUNBOOK.md`.

## Old cart checkout (0014)

The function that used these columns is gone. Shop checks out with `shop-checkout`, and Same-Day Stores with `same-day-checkout`. 0014 stays applied: the columns are on old orders, and `stripe-sweep-abandoned-carts` and `stripe-webhook` still close those out. `REQUIRE_CHECKOUT_ATTEMPT_ID` is no longer read and can be unset.

## Abandoned cart sweep breaker

The give-up breaker does not trip on a one-order pass. It needs at least two retrieves, and more than half of them `resource_missing`, or a failed account probe. The probe calls `balance.retrieve`. A key without `balance:read` fails that call and give-ups stay disabled. A key from another Stripe account passes the probe, because the call succeeds for that account. Set `STRIPE_ACCOUNT_ID` to the expected `acct_...` id so a key for a different account fails the probe. A skipped pass writes one open `abandoned cart sweep skipped give-up` row; further skips do not add another while that row is open.
## Laundry payment signal

The app reads `orders.payment_status` on the order row (`orders.id`). The owner can select it. `orders_protect_payment` blocks authenticated and anon updates, including the owner, a driver, and WashHQ. `service_role` writes it.

Allowed values:

`unpaid`, `none`, `method_saved`, `charging`, `processing`, `authentication_required`, `payment_needed`, `charged`, `paid`, `failed`, `canceled`

A succeeded PaymentIntent writes `paid` from `finish_laundry_charge`, in the same transaction that clears `authentication_expires_at` and `sweep_leased_until`. `charged` remains allowed for rows settled before that. `orders.paid` is also true. A retryable decline stays `payment_needed`. Terminal `failed` and `canceled` are written by `apply_laundry_payment_signal`.

## Turning on laundry 3DS holds

There is one hosted project, `iqnmpvxgdwoixfxmqhba`, and it serves TestFlight.

Deploy #35 only after migrations 0013 through 0024 are applied, in order. `0027` is #45's requeue migration and is not this change. The acknowledged info-row writer is `0030_backend_info_rows`. `0019` and `0023` are retired. These flag rules land before `LAUNDRY_3DS_HOLDS_ENABLED` is ever set to `true`. Set `LAUNDRY_3DS_HOLDS_ALLOWLIST` to the comma-separated auth user ids for the device test. The functions read both values with `Deno.env.get` on each request and decide from the order's `user_id`. Nothing the client sends selects the path.

`LAUNDRY_3DS_HOLDS_ENABLED` is parsed strictly:

| Value | Holds |
| --- | --- |
| `true` | On for every customer |
| `false` | Kill switch. Off for every customer, including the allowlist |
| Unset or empty | Allowlist only |
| Any other value, including `1`, `on`, and `yes` | Off for every customer, and one `laundry-3ds-flag` error row |

Whitespace around the flag is ignored. `TRUE` is not `true`. The allowlist ignores blank tokens, so a trailing comma or a doubled comma is valid. A token that is not a user id fails closed for every customer, including when the flag is `true`, and writes at most one open `laundry-3ds-allowlist` row. A repeat refreshes `last_seen` instead of inserting another row.

Rollback deploys the previous laundry functions before it drops `0030_backend_info_rows`. Those functions call `record_backend_info`. Drop `0035_open_backend_error` only after the functions that call `record_open_backend_error` are gone.

1. Deploy the #35 migrations and functions with the global flag unset and the allowlist set to the test ids.
2. Ship the TestFlight build that contains #41.
3. On that TestFlight build, complete a device 3DS check with card `4000 0027 6000 3184` while signed in as an allowlisted user. Do not set the global flag before that check passes. With the customer allowlisted, an owner retry reconfirms the same PaymentIntent on-session (`off_session=false`, `use_stripe_sdk=true`, idempotency key `laundry-3ds-confirm:<pi_id>:<claim_nonce>`) so the app can call `handleNextAction`. It does not create a second PaymentIntent.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ALLOWLIST=<test-user-uuid> --project-ref iqnmpvxgdwoixfxmqhba
```

4. After the device check passes, the global flag turns holds on for every customer. A function redeploy is not required.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true --project-ref iqnmpvxgdwoixfxmqhba
```

5. Rollback is unsetting the flag and clearing the allowlist. Behavior returns to `payment_needed`. No function redeploy.

```bash
supabase secrets unset LAUNDRY_3DS_HOLDS_ENABLED --project-ref iqnmpvxgdwoixfxmqhba
supabase secrets unset LAUNDRY_3DS_HOLDS_ALLOWLIST --project-ref iqnmpvxgdwoixfxmqhba
```

Older TestFlight builds that do not contain #41 have no Verify your card banner. While the flag is on, those builds can land on `authentication_required` and show nothing for the hold.

## Backend error alerts

`0026_backend_error_alerts` seeds `private.alert_dispatch` (`id = 1`). `dispatch_backend_error_alerts` sends nothing when that row is missing, when `function_url` is blank, or when `alert_signing_secret` is not in Vault. From 0145 that is off, not an error: one note a day says what's missing, already acknowledged, so `check-backend-errors` stays green. The first run after both are there sends. A failed send is still an open error.

A stripe-webhook fingerprint is the source, the message, `seen_count`, and `stripe_event_id`. A different Stripe event with the same reason pages inside the hour. A reclaim of the same event pages when `seen_count` changes.

An unmarked send claim lasts 2 minutes. That lease is separate from the 60-minute dedupe on a sent claim. When the lease expires, the dispatcher records an `alert-sender` failure and the open error is sent again.

A later successful send sets `resolved_at` and `acknowledged_at` on the open `alert-sender` row for that incident, and the health check clears.

`private.redact_text` is the send-time redaction. The dispatcher payload builder runs it (through `public.redact_alert_text`) and `send-backend-alert` runs the same rules again, so a row inserted without `record_backend_error` is still covered. That includes unseparated and E.164 phone numbers, `seti_` secrets, and `sk_live_` / `rk_live_` / `pk_live_` / `whsec_` keys. `0034_alert_redaction_followups` strips spaces, dots, and dashes from a 13-19 digit run before the Luhn check, and keeps only the leading E.164 prefix (15 digits max) of a spaced international number so a following date stays.

Set the edge secrets and the Vault secret to the same signing value. Do not commit them.

- `ALERT_DESTINATION` is `sentry`, `email`, or `none`. Unset is `email` once both `ALERT_EMAIL_*` secrets are there, and `none` until then. `SENTRY_DSN` alone never picks `sentry`, because crash reporting uses it too. A destination whose own secrets are missing counts as off: nothing is sent, and the daily note names them. `none` still writes `private.alert_heartbeats` and returns `configured: false`. A 200 with `configured: false` does not clear an open alert-sender incident.
- `SENTRY_DSN` is the Sentry DSN. It is placed in the envelope header and is not logged.
- `ALERT_EMAIL_WEBHOOK_URL` is the email webhook. `ALERT_EMAIL_WEBHOOK_TOKEN` is sent as `Authorization: Bearer`.
- `ALERT_SIGNING_SECRET` verifies `x-alert-signature` over the timestamp, nonce, and body. The same value is Vault secret `alert_signing_secret`, which the cron uses to sign. It is not the push secret.
- `function_url` on `private.alert_dispatch` is the `send-backend-alert` URL, for example `https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1/send-backend-alert`.

Smoke test after deploy: insert one unacknowledged `private.backend_errors` row, wait one cron tick (`*/5`), and expect exactly one alert, a 200 in `net._http_response`, and no second send for 55 minutes.
