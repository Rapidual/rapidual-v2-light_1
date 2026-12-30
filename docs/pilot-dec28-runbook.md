# Monday, December 28: getting the server ready for Newport Beach

One person, about 45 minutes. It takes the hosted database from **0070 to 0095**, puts up the matching functions, and sends a TestFlight build. Newport Beach pickups are Thursday, December 31.

**All of this was run on a copy on December 27**: a database at 0070 with 33 people and 30 orders in it, 20 of them for December 31, and the real functions. It went up, was broken on purpose, was caught, and went back, with every row the same. `node e2e/pilot-day-local.mjs` does it all again. **Nothing has been run on the hosted project.**

**When:** Monday, after the last stop of the day. Never on a pickup morning.

| You're deploying | From |
| --- | --- |
| Database and functions | commit `a675af8` |
| The app | commit `952158c` |

**"Stop" means:** leave everything as it is, copy what the screen says, and ask Claude in the Rapidual chat. Nothing on this page gets worse by waiting.

Use these two commits, even if `main` has moved on. **Don't merge the big train (#195 and up) before this is done.** It isn't needed for Thursday.

**Two things that would have gone wrong, and how this page avoids them:**

- **An older Supabase CLI can't deploy these functions.** 2.72.7 stops with "Unsupported lockfile version." Every command here uses **2.122.1**, through `npx`, so what's installed on your Mac doesn't matter.
- **`supabase functions download` doesn't make a copy you can put back.** It leaves out the code functions share. `pilot-day.mjs save` keeps the exact files Supabase runs.

## 0. Set up (10 minutes)

You need a Mac with `git`, `python3`, `psql`, `node`, `pnpm`, and **Docker running**. You need to be able to sign in to Supabase, Stripe (test mode), and Expo.

```bash
git clone https://github.com/Rapidual/rapidual-v2-light_1.git pilot && cd pilot
git checkout a675af8
pnpm install
git show origin/claude/pilot-harness:scripts/pilot-day.mjs > ~/pilot-day.mjs
alias sb='npx -y supabase@2.122.1'
```

Then the four keys. Paste each one and press Return. Nothing shows. **Never put one in chat, a file, or a screenshot.**

```bash
read -rs DATABASE_URL && export DATABASE_URL                       # Supabase: Connect, Session pooler
read -rs SUPABASE_ACCESS_TOKEN && export SUPABASE_ACCESS_TOKEN     # supabase.com/dashboard/account/tokens. Make one for tonight
read -rs SUPABASE_ANON_KEY && export SUPABASE_ANON_KEY             # Supabase: Settings, API keys. The anon or publishable one
read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY             # Stripe, in test mode: starts with sk_test_
```

## 1. Is it safe to start? (1 minute, only reads)

```bash
node ~/pilot-day.mjs before
```

It checks this folder, Docker, that the database is ours and at 0070, that today's stops are done, that every secret the functions need is there, that the server's Stripe key is a **test** key, and that there's a backup from today. It reads secret names, never values.

**It has to say GO.** Then look at the backup yourself: Supabase dashboard, Database, Backups. **That's the only way to get lost rows back.** If your plan has none, stop and turn it on.

| ✘ | What to do |
| --- | --- |
| At 0070 | Stop. This page doesn't fit the server |
| Secrets | Sections 2 and 3 of [go-live-runbook.md](go-live-runbook.md) |
| Test mode | The server has a different Stripe key than the one you pasted. Paste the one from Supabase, or put the test key there. A TestFlight app has a test key, so with a live one on the server no card saves |
| Today's stops | Wait for the last one |

## 2. Save what's there (5 minutes)

```bash
node ~/pilot-day.mjs save
node ~/pilot-day.mjs try-restore --yes iqnmpvxgdwoixfxmqhba

sb db dump --db-url "$DATABASE_URL" -f ~/rapidual-backup/schema.sql
sb db dump --db-url "$DATABASE_URL" --data-only -x storage.buckets -f ~/rapidual-backup/data.sql
ls -lh ~/rapidual-backup       # nothing is empty
```

- **`save`** only reads. It copies every live function, remembers every row by a fingerprint, and writes `~/rapidual-backup/GO-BACK.txt`.
- **`try-restore`** proves going back works before you need it. It puts one saved copy up under a throwaway name, `restore-check`, reads it back, and deletes it. No live function is touched. This is the one step that couldn't be tried on the real project from here, so **if it says no, stop.**

`data.sql` holds customers' names and addresses. Keep the folder on this Mac, and delete it after January 4.

## 3. The database (2 minutes)

```bash
python3 scripts/apply_migs.py --mode apply --check-only     # the 22 files below, and nothing else
python3 scripts/apply_migs.py --fail-on-warning
```

The 22: 0071 0072 0073 0074 0075 0076 0077 0078 0080 0081 0082 0083 0086 0087 0088 0089 0090 0091 0092 0093 0094 0095. 0079, 0084, and 0085 were retired. Don't set `ALLOW_RESERVED_GAP`.

**Good:** 22 lines that say `applied`, and the last is `applied 0095_remove_address.sql`.

**A file failed?** That file is undone by itself, and the rest wait. The server is safe where it stopped. Copy the error, and go to "Going back."

## 4. The functions (5 minutes)

```bash
bash scripts/check-verify-jwt.sh                                  # expect no errors
sb functions deploy --project-ref iqnmpvxgdwoixfxmqhba            # all 45
```

Deploy from this folder, and never with `--no-verify-jwt`: `config.toml` says which 15 check their own signature.

## 5. Go or no-go (under 2 minutes, only reads)

```bash
node ~/pilot-day.mjs after
```

It checks that all 45 functions are up, awake, and turn strangers away, that Newport Beach is open on the 31st with the right windows, that every booked pickup has its two stops, and that no customer's row changed. **It has to say GO.**

| ✘ | What to do |
| --- | --- |
| At 0095, Tonight's files are recorded | Run step 3 again. It picks up where it stopped |
| Newport Beach is open, Closed days | Go back |
| Every new switch is off | `update app_settings set value = value \|\| '{"enabled": false}' where key = 'THE-KEY';` |
| Every table has its row lock, A new account still gets a profile | **Go back now** |
| Notifications, Failed cards | A secret from the last release is missing. Section 2 of [go-live-runbook.md](go-live-runbook.md). Nothing was broken tonight |
| Each booked pickup, Laundry comes back Monday | Admin, Orders: open that order and book it again. Don't go back |
| Someone can drive, count, and assign | Step 8 has the line for it |
| Functions: Deployed, Awake, Errors | Run step 4 again. Twice in a row? Put the old functions back |
| Functions: Who may call, Strangers, A forged Stripe message | **Put the old functions back now** |
| Rows | It names each one. A customer or driver using the app just then changes rows, and that's fine. Anything you can't explain: stop |
| All 18 timers, No new server errors | Stop |

## 6. The app (10 minutes, then Apple's wait)

```bash
git checkout 952158c && pnpm install
cd apps/consumer && eas env:list --environment preview && cd ../..       # find the Stripe key. It starts with pk_test_
read -r EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY && export EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY
node ~/pilot-day.mjs before --app                                        # it has to say GO

cd apps/consumer
eas build --platform ios --profile testflight
eas submit --platform ios --profile testflight --latest
```

In App Store Connect, TestFlight, add your team under **Internal Testing**. They don't wait for Apple's review. Don't submit it to the App Store.

The app already on people's phones keeps working. This step can wait until Tuesday.

**Leave every switch off.** December 31 needs none of them.

## 7. Going back

```bash
node ~/pilot-day.mjs back      # prints the exact commands, from what's on the server right now. Changes nothing
```

Pick the smallest one that fixes it.

| What's wrong | Do this |
| --- | --- |
| A function | Put back the old functions. Leave the database |
| Something the database does | Old functions first, **then** the database |
| The app | In TestFlight, expire the new build. The last one still works |
| Rows are missing or wrong | Touch nothing. Use the dashboard's backup, and stop |

**The old functions.** The exact copies you saved, checked before and after:

```bash
node ~/pilot-day.mjs restore --yes iqnmpvxgdwoixfxmqhba                      # all of them
node ~/pilot-day.mjs restore quote-laundry --yes iqnmpvxgdwoixfxmqhba        # or one
```

If that can't, the last line of `GO-BACK.txt` deploys them from the code that was live.

**The database, back to 0070.** From the `pilot` folder. `back` prints this with only the files that are on:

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
- Afterward, `node ~/pilot-day.mjs before` says GO again.

**The two backup files are for looking things up, or for a new project. Don't load them into the hosted one.** It was tried: `schema.sql` alone doesn't bring back sign-ups, photo rules, or timers. What works is a new project built from the migrations up to 0070, its tables emptied, then `data.sql` in one transaction. Every row came back the same. Photos aren't in either file.

## 8. Before Thursday

- [ ] **Tuesday night:** book the test pickup. You need an account that can do everything: `update profiles set is_driver = true, is_washhq = true, is_admin = true where id = (select id from auth.users where email = 'YOUR-EMAIL');` Then two bags, for **Wednesday**, at a real Huntington Beach address (92648), with card `4242 4242 4242 4242`.
- [ ] **Wednesday:** the 10-minute check in [release-1.2.md](release-1.2.md), section 5. The receipt says **$13.00**.
- [ ] **Wednesday, 6 PM:** Admin, Assign, Thursday. Every Newport stop has a driver.
- [ ] **Run `node ~/pilot-day.mjs after` again.** Under Rows, it will say what changed since Monday, which is people using the app. Everything else is a ✔.

**Thursday:** Newport's windows start at 8, 11, and 2. The driver goes online at 8. Friday is closed, and everything goes back **Monday, January 4**.

This is Stripe test mode, so **nobody's card is charged**, and Thursday's pickups are free. Real money needs live keys, and one day isn't worth rushing them.

**When it's all done:** delete tonight's token at supabase.com/dashboard/account/tokens, and close the terminal.
