# Monday, December 28: getting the server ready for Newport Beach

One person, about 45 minutes. It takes the hosted database from **0070 to 0095**, puts up the matching functions, and sends a TestFlight build. Newport Beach pickups are Thursday, December 31.

**Every database step here was run on a copy on December 27**: a database at 0070 with 33 people and 30 orders in it, 20 of them for December 31. All 22 files went on in under 10 seconds, and no customer's row changed. Going back was run too. **Nothing has been run on the hosted project.** What couldn't be tried from here is marked.

**When:** Monday, after the last stop of the day. Never on a pickup morning.

| You're deploying | From |
| --- | --- |
| Database and functions | commit `a675af8` |
| The app | commit `952158c` |

**"Stop" means:** leave everything as it is, copy what the screen says, and ask Claude in the Rapidual chat. Nothing on this page gets worse by waiting.

Use these two commits, even if `main` has moved on. `a675af8` is the last commit before some numbers were held for other pull requests, and the script won't go past those. The app at `952158c` was run against this exact server: all 25 test flows passed.

**Don't merge the big train (#195 to #246) before this is done.** It isn't needed for Thursday.

## 0. Before you start (10 minutes)

- [ ] A Mac with `git`, `python3`, `psql`, `node`, `pnpm`, the Supabase CLI, and **Docker running**. The backup needs Docker.
- [ ] You can sign in to Supabase, Stripe (test mode), and Expo.
- [ ] In the Supabase dashboard, Database, Backups: there's a backup from today. **That's your real safety net.** If your plan has none, stop and turn it on.
- [ ] Keys go only in this terminal. Never in chat, a file in the repo, or a screenshot.

```bash
git clone https://github.com/Rapidual/rapidual-v2-light_1.git pilot && cd pilot
git checkout a675af8
pnpm install

supabase login
supabase link --project-ref iqnmpvxgdwoixfxmqhba

read -rs DATABASE_URL && export DATABASE_URL    # paste it, press Return. Nothing shows
```

**Is the server ready for this?** These come from the last release. Names only:

```bash
supabase secrets list
```

You should see `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_ACCOUNT_ID`, `REPORT_EMAIL_SECRET`, `ROUTE_DISTANCES_SECRET`, `ALERT_SIGNING_SECRET`, `LAUNDRY_RETRY_SECRET`, and `CART_SWEEP_SECRET`. One missing? Do sections 2 and 3 of [go-live-runbook.md](go-live-runbook.md) first.

The only new one is **`MAPBOX_SERVER_TOKEN`**, and it's optional. Without it, customers see no arrival time, and everything else works.

`STRIPE_SECRET_KEY` has to be the **test** key, because the TestFlight app has a test key. With a mismatch, no card can be saved.

## 1. What's on the server now? (1 minute, changes nothing)

```bash
python3 scripts/apply_migs.py --mode apply --check-only
```

**It must list exactly these 22 files:** 0071 0072 0073 0074 0075 0076 0077 0078 0080 0081 0082 0083 0086 0087 0088 0089 0090 0091 0092 0093 0094 0095.

0079, 0084, and 0085 were retired, so they have no file. **Any other list: stop.** The server isn't at 0070, and this page doesn't fit it. Don't set `ALLOW_RESERVED_GAP`.

## 2. Save what's there (5 minutes)

```bash
mkdir -p ~/rapidual-backup && chmod 700 ~/rapidual-backup

supabase db dump --db-url "$DATABASE_URL" -f ~/rapidual-backup/schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -x storage.buckets -f ~/rapidual-backup/data.sql
ls -lh ~/rapidual-backup       # both files, and neither is empty

# The functions as they are now. Not rehearsed: it needs the hosted project.
supabase functions list -o json > ~/rapidual-backup/functions.json
mkdir -p ~/rapidual-backup/fns/supabase && cp supabase/config.toml ~/rapidual-backup/fns/supabase/
( cd ~/rapidual-backup/fns && for f in $(python3 -c "import json,os;[print(x['slug']) for x in json.load(open(os.path.expanduser('~/rapidual-backup/functions.json')))]"); do
    supabase functions download "$f" --project-ref iqnmpvxgdwoixfxmqhba </dev/null; done )
```

These files hold customers' names and addresses. Keep them on this Mac, and delete them after January 4.

## 3. The database (2 minutes)

```bash
python3 scripts/apply_migs.py --fail-on-warning
```

**Good:** 22 lines that say `applied`, and the last is `applied 0095_remove_address.sql`.

**A file failed?** That file is undone by itself, and the rest wait. The server is safe where it stopped. Copy the error, and go to "Going back."

`python3 scripts/apply_migs.py --mode verify` may say a number at or below 0070 "has no sha256". Those went on before anyone recorded them. It isn't about tonight. Check 2 below covers tonight's 22.

## 4. The functions (5 minutes)

```bash
bash scripts/check-verify-jwt.sh        # expect no errors
supabase functions deploy               # all 45
supabase functions list                 # 45 or more, all ACTIVE
```

`config.toml` says which 15 can be called without a customer's sign-in, because each checks its own signature. That's why you deploy from this folder, and never with `--no-verify-jwt`.

## 5. Go or no-go (3 minutes)

Paste this whole block. It only reads.

```bash
cat > /tmp/gonogo.sql <<'SQL'
\pset footer off
\pset format aligned
with c(n, what, good, found) as (
  select 1, 'Database is at 0095, and nothing is missing', count(*) = 86 and max(version) = '0095', count(*) || ' applied, newest ' || max(version) from supabase_migrations.schema_migrations
  union all select 2, 'Every file from tonight is recorded', count(*) = 22, count(*) || ' of 22' from private.migration_checksums where version between '0071' and '0095'
  union all select 3, 'Newport Beach is open December 31', public.is_extra_pickup_day('oc-newport-coast', '2026-12-31'), public.is_extra_pickup_day('oc-newport-coast', '2026-12-31')::text
  union all select 4, 'Closed December 25 and January 1', public.closed_date_name('2026-12-25') is not null and public.closed_date_name('2027-01-01') is not null, concat_ws(', ', public.closed_date_name('2026-12-25'), public.closed_date_name('2027-01-01'))
  union all select 5, 'Every new switch is off', count(*) = 0, coalesce(string_agg(key, ', '), 'none on') from public.app_settings where key in ('admin_console', 'beta_feedback', 'drive_routing', 'laundry_care', 'on_demand', 'ops_alerts', 'referrals', 'routing_insertion', 'routing_quote', 'shop', 'shop_plus') and value ->> 'enabled' = 'true'
  union all select 6, 'Every table people can reach has its row lock', count(*) = 0, count(*) || ' without' from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity and relname <> 'spatial_ref_sys'
  union all select 7, 'A new account still gets a profile', count(*) = 2, string_agg(tgname, ', ') from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal
  union all select 8, 'All 18 timers are on', count(*) filter (where active) = 18, count(*) filter (where active) || ' on' from cron.job
  union all select 9, 'Notifications have their secret', count(*) = 1, count(*) || ' of 1' from vault.secrets where name = 'push_dispatch_secret'
  union all select 10, 'Failed cards will be tried again', count(*) = 1, count(*) || ' of 1' from private.laundry_retry where function_url like 'https://%/functions/v1/stripe-retry-laundry' and length(secret) >= 32
  union all select 11, 'December 31 pickups each have a pickup and a return', count(*) filter (where stops <> 2) = 0, count(*) || ' booked, ' || count(*) filter (where stops <> 2) || ' missing a stop' from (select o.id, (select count(*) from public.stops s where s.order_id = o.id) as stops from public.orders o where o.stage = 'scheduled' and (o.scheduled_for at time zone 'America/Los_Angeles')::date = '2026-12-31') t
  union all select 12, 'Their laundry comes back Monday, January 4', count(*) filter (where r.service_date <> '2027-01-04') = 0, count(*) || ' returns' from public.stops p join public.stops r on r.order_id = p.order_id and r.kind = 'laundry_return' where p.kind = 'laundry_pickup' and p.service_date = '2026-12-31'
  union all select 13, 'Someone can drive, count, and assign', bool_or(is_driver) and bool_or(is_washhq) and bool_or(is_admin), count(*) filter (where is_driver) || ' drivers, ' || count(*) filter (where is_washhq) || ' WashHQ, ' || count(*) filter (where is_admin) || ' admins' from public.profiles
  union all select 14, 'No new server errors', count(*) = 0, coalesce(string_agg(distinct source || ': ' || message, '; '), 'none') from private.backend_errors where acknowledged_at is null and message <> 'alert_dispatch is not configured'
)
select n as "#", case when good then 'GO' else 'NO-GO' end as " ", what as "Check", found as "Found" from c order by n;
SQL
psql "$DATABASE_URL" -X -q -f /tmp/gonogo.sql
```

**All 14 say GO: go on to step 6.** If one says NO-GO:

| # | What to do |
| --- | --- |
| 1, 2 | Not every file went on. Run step 3 again. It picks up where it stopped |
| 3, 4 | Go back. Newport's day, or a closed day, is wrong |
| 5 | A switch is on that shouldn't be. Turn it off: `update app_settings set value = value || '{"enabled": false}' where key = 'THE-KEY';` |
| 6, 7 | **Go back now.** 6 means a table is open to people it shouldn't be. 7 means nobody new can sign up |
| 8 | A timer is off. `select jobname, active from cron.job order by 1;` and stop |
| 9, 10 | A secret from the last release is missing. Section 2 of [go-live-runbook.md](go-live-runbook.md). Nothing was broken tonight |
| 11, 12 | A Thursday order isn't on a route right. Admin, Orders: open it and book it again. Don't go back |
| 13 | Nobody is marked as a driver, WashHQ, or admin. The Wednesday check below has the line for it |
| 14 | Read the message. One about a missing secret is 9 or 10. Anything else: stop |

**Then try it from the outside.** These two tools are newer than `a675af8`, so fetch them first:

```bash
git fetch origin claude/chaos-and-polish
git show f6849769:scripts/pilot-smoke.mjs > scripts/pilot-smoke.mjs
git show f6849769:scripts/pilot-preflight.mjs > scripts/pilot-preflight.mjs

read -rs SUPABASE_URL && export SUPABASE_URL
read -rs SUPABASE_ANON_KEY && export SUPABASE_ANON_KEY
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY      # it stops if this is a live key

node scripts/pilot-smoke.mjs --write iqnmpvxgdwoixfxmqhba
```

It books a pickup as a made-up customer, tries to break in, and takes it all back out. Expect it to pass, **except these two, which are fine on this version:**

- **"Visitors can't write."** This version still has a loose permission underneath. The row locks above it hold: a visitor changed and deleted nothing in the rehearsal. #241 closes it.
- **The webhook check**, if it names only `payment_intent.amount_capturable_updated`. That event is for Pick up now and stores, and both are off. Leave the webhook alone.

Anything else that fails is a no-go. When you're done: `git checkout scripts/ && git clean -f scripts/`.

## 6. The app (10 minutes, then Apple's wait)

```bash
git checkout 952158c && pnpm install
cd apps/consumer
eas env:list --environment preview        # the Stripe key starts with pk_test_
eas build --platform ios --profile testflight
eas submit --platform ios --profile testflight --latest
```

In App Store Connect, TestFlight, add your team under **Internal Testing**. They don't wait for Apple's review. Don't submit it to the App Store.

The app already on people's phones keeps working. This step can wait until Tuesday.

**Leave every switch off.** December 31 needs none of them.

## 7. Going back

Pick the smallest one that fixes it.

| What's wrong | Do this |
| --- | --- |
| A function | Put back the old functions, below. Leave the database |
| Something the database does | Old functions first, **then** the database |
| The app | In TestFlight, expire the new build. The last one still works |
| Rows are missing or wrong | Touch nothing. Use the dashboard's backup, and stop |

**The old functions.** Not rehearsed: it needs the hosted project.

```bash
cd ~/rapidual-backup/fns && supabase functions deploy --project-ref iqnmpvxgdwoixfxmqhba; cd -
```

**The database, back to 0070.** Run on the copy: all 22 came off, and every customer row was the same as before. From the `pilot` folder:

```bash
git checkout a675af8
undo() {
  f=$(ls supabase/rollbacks/$1_*.sql) || return 1
  psql "$DATABASE_URL" -X -q --single-transaction -v ON_ERROR_STOP=1 -v force_data_loss=off -f "$f" \
    -c "delete from private.migration_checksums where version = '$1'" \
    -c "delete from supabase_migrations.schema_migrations where version = '$1'" && echo "undid $1"
}
for v in 0095 0094 0093 0092 0091 0090 0089 0088 0087 0086 0083 0082 0081 0080 0078 0077 0076 0075 0074 0073 0072 0071; do undo $v || break; done
```

- It stops at the first file that fails, and that file is left as it was. A file refuses if it would delete a record of money. **Don't force it.** Stop there.
- To undo only some, shorten the list. Always start at the newest, and never skip one.
- What the new features stored is deleted. With every switch off, that's nothing.
- `scripts/rollback-migration.py` is in the older notes. It only knows 0015, 0016, and 0017, and refuses the rest.
- Afterward, step 1's command lists the same 22 files again.

**The two backup files are for looking things up, or for a new project. Don't load them into the hosted one.** It was tried: `schema.sql` alone doesn't bring back sign-ups, photo rules, or timers. What works is a new project built from the migrations up to 0070, its tables emptied, then `data.sql` in one transaction. Every row came back the same. Photos aren't in either file.

## 8. Before Thursday

- [ ] **Tuesday night:** book the test pickup. You need an account that can do everything: `update profiles set is_driver = true, is_washhq = true, is_admin = true where id = (select id from auth.users where email = 'YOUR-EMAIL');` Then two bags, for **Wednesday**, at a real Huntington Beach address (92648), with card `4242 4242 4242 4242`.
- [ ] **Wednesday:** the 10-minute check in [release-1.2.md](release-1.2.md), section 5. The receipt says **$13.00**.
- [ ] **Wednesday, 6 PM:** Admin, Assign, Thursday. Every Newport stop has a driver.
- [ ] **Run step 5's block again.** All 14 still say GO.

**Thursday:** Newport's windows start at 8, 11, and 2. The driver goes online at 8. Friday is closed, and everything goes back **Monday, January 4**.

This is Stripe test mode, so **nobody's card is charged**, and Thursday's pickups are free. Real money needs live keys, and one day isn't worth rushing them.
