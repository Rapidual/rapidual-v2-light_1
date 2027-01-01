# Release 1.2: deploy order

**Deploying for December 31? Follow [pilot-dec28-runbook.md](pilot-dec28-runbook.md), step by step.** This page has the background.

Database, then functions, then the app. The app already on phones keeps working after steps 1 and 2. **Nothing here has been run on the hosted project.** Every database command below has been run on a copy that started at 0070, like hosted.

## The short version, for the Newport Beach pickup on Thursday, December 31

1. Database: apply every file from 0071 through 0095. 0079, 0084, and 0085 are retired, so they have no files.
2. Functions: deploy all of them.
3. App: one TestFlight build, with Stripe's test key. Nobody's card is really charged.
4. Switches: none. Leave everything off.
5. Do the 10-minute check on Wednesday, December 30. Book its pickup by Tuesday night.

The app stays on TestFlight. These steps do not submit it to the App Store.

## 1. Database

Hosted is at **0070**.

| Numbers | What | On `main`? |
|---|---|---|
| 0071 to 0076 | Routing 1.0 | Yes |
| 0077, 0078 | Live ETA quote (#168), ops alerts (#170) | Yes |
| 0079 | Retired. Routing held this slot and no file uses it | Retired |
| 0080 to 0083 | Hardening, on-demand rules, Drive mode, admin console | Yes |
| 0084, 0085 | Retired. #166 uses 0090, and #158 closed | Retired here and in #177 |
| 0086 to 0089 | Marketplace extras, customer extras, laundry care, quality | Yes |
| 0090 | Refunds sent from Stripe's dashboard (#166) | Yes |
| 0091 | Arrival times only from Mapbox | Yes |
| 0092 | Feedback from testers (#180) | Once #180 is merged |
| 0093 | "Get it today," stock by barcode, a store's week, gift notes (#181) | Once #181 is merged |
| 0094 | Which big stores' names may show | In this pull request |
| 0095 | Removing a saved address | In this pull request |

**Numbers go on in order, and a number can't be filled in later.** Merge #180, #181, and this one before you deploy, in that order, and one run covers 0071 through 0095. Deploying sooner is fine too: it stops at the last number on `main`, and the rest go on later.

### 0071 through 0095

**Deploy the database from `a675af8`, not from the newest `main`.** Later merges skipped 0102 to 0104 and 0107, which are reserved for #195, #197, and #199, and 0118, for #221. The script refuses to go past them. `a675af8` is the last commit on `main` before the gap. It has all of 0071 through 0095, which is everything December 31 needs. The rest goes on later, once those numbers are merged or retired.

```bash
git checkout a675af8
export DATABASE_URL=<in your own terminal, never in chat>

supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -x storage.buckets -f backup-data.sql

python3 scripts/apply_migs.py --mode apply --check-only     # expect every file from 0071 through 0095
python3 scripts/apply_migs.py --fail-on-warning
python3 scripts/apply_migs.py --mode verify                 # expect "verify: checksums match"
```

- The first command should list 0071, 0072, 0073, 0074, 0075, 0076, 0077, 0078, 0080, 0081, 0082, 0083, 0086, 0087, 0088, 0089, 0090, 0091, 0092, 0093, 0094, and 0095. Anything else means hosted isn't at 0070. Stop, and ask.
- `verify` says "has no sha256" for a number at or below 0070? That file was applied without this script, so nobody recorded it. It isn't a failure of what you just did. Send me the list.
- Don't set `ALLOW_RESERVED_GAP` to get past a missing number. Merge or retire that number first.

Then check Newport. Expect `Christmas Day`, `New Year's Day`, and `true`:

```sql
select closed_date_name('2026-12-25'), closed_date_name('2027-01-01'), is_extra_pickup_day('oc-newport-coast', '2026-12-31');
```

To go back, use the commands in [pilot-dec28-runbook.md](pilot-dec28-runbook.md), section 7, newest first. They delete what the new features stored, and stop if there's money on record. `scripts/rollback-migration.py` only knows 0015, 0016, and 0017.

## 2. Functions

```bash
git checkout a675af8          # the same commit as the database. Newer functions expect newer tables
npx -y supabase@2.122.1 functions deploy --project-ref iqnmpvxgdwoixfxmqhba     # all of them. 2.72.7 and older can't read our deno.lock
```

`MAPBOX_SERVER_TOKEN` is the only secret Routing needs. Without it, the engine falls back to straight-line guesses for its own ordering, and customers see no arrival time at all.

The other secrets are in [go-live-runbook.md](go-live-runbook.md), section 2. If release 1.1's functions were never deployed, do section 2 of [release-1.1.md](release-1.1.md) first.

0080 is on `main`. After it is applied, a store cart paid twice from two phones is matched to the first order. Stores stay closed until you open them.

## 3. App

```bash
git checkout main && git pull # the app is the newest one. It works with this server
cd apps/consumer
eas env:list --environment preview          # five names, and the Stripe key starts with pk_test_
eas build --platform ios --profile testflight
eas submit --platform ios --profile testflight --latest
```

The version is **1.2.0**. One build covers 1.1 and 1.2. For December 31, add your team under **Internal Testing** in TestFlight. Those testers don't wait for Apple's review.

The server's `STRIPE_SECRET_KEY` must be the test key too. A test app with a live server can't save a card. Moving to real money is in [app-store-submission.md](app-store-submission.md), step 6.

## 4. Switches

**December 31 needs none of them.** All are off after a deploy. Run each in the SQL editor. To turn one off, use the same line with `false`.

| What people get | Needs | Command | Turn it on when |
|---|---|---|---|
| **Admin console:** today on a map, orders, refunds, numbers | 0083 | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'admin_console';` | Right after 0083 is on |
| **Rewash, refund, and damage claims** | 0088 | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'laundry_care';` | Launch day |
| **Scan clean bags out,** and each bag's times on Track | 0088 | `update app_settings set value = value \|\| '{"outtake": true, "bag_times": true}' where key = 'laundry_care';` | WashHQ has practiced once |
| **Drive mode:** the planned route and arrival times | 0082 | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'drive_routing';` | One driver is ready to try it for a day |
| **A message at each step** | 0087 | `update app_settings set value = value \|\| '{"stages": true}' where key = 'delight';` | A push has arrived on a real phone |
| **Arrival times and the moving driver, one customer at a time** | 0087, 0091 | `update app_settings set value = value \|\| '{"eta": true}' where key = 'delight';` | Drive mode has been on for a week, and its times were right |
| **Feedback** from testers, on every screen | 0092 | `update app_settings set value = '{"enabled": true}' where key = 'beta_feedback';` | Right away. It's for TestFlight |
| **Favorites, order again, swaps, store tracking,** "get it today," gift notes, and a store's week | 0086, 0093 | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'shop_plus';` | The day local stores open |
| **Share with a neighbor,** $5 each | 0087 | `update app_settings set value = value \|\| '{"enabled": true, "friend_cents": 500, "credit_cents": 500}' where key = 'referrals';` | You've settled on the amounts |
| **Offer several stops at once** | 0082 | `update app_settings set value = value \|\| '{"offers": true}' where key = 'drive_routing';` | Prop 22 is settled, and you've set what it pays |
| **On-demand pickup,** and its offers to drivers | 0055 | Admin, Account, Pick up now | Prop 22 is settled, and drivers are scheduled |
| **Driver pay** and **store pay** | 0063, 0066 | [go-live-runbook.md](go-live-runbook.md), "Driver payouts" and "Paying stores" | Same, and Stripe Connect |
| **Store delivery on weekends.** Laundry stays Monday to Friday | 0119 | `update app_settings set value = value \|\| '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'shop';` Back to weekdays: `update app_settings set value = value - 'days' where key = 'shop';` | A driver works Saturdays and Sundays |
| **Same-Day Stores.** The Shop tab: real stores, held on the card first, bought by us | 0120 | `docs/same-day-stores.md`, step 5 | Branches confirmed, items with photos, and someone buying from 8 AM to 4 PM |
| **A big store's name** on Home and in Shop | 0094 | Admin, Stores, Selling, Big stores | That store has said yes in writing |
| **Local stores** and **store checkout** | 0053, 0064 | [go-live-runbook.md](go-live-runbook.md), "Store orders" | A store, a sales tax rate, and seller terms |
| **Applications** from drivers and stores | 0050, 0065 | [go-live-runbook.md](go-live-runbook.md), section 9 | The privacy page covers their photos |
| **Background checks** | 0051 | [driver-checks.md](driver-checks.md) | A Checkr account |

"Pick up now" isn't a separate switch on Home anymore. It's first wherever on-demand is open.

Miles and CO₂ aren't a switch. They say "coming soon" until the real WashHQ address is set, then count from measured routes only.

See where everything stands:

```sql
select key, value from app_settings order by key;
```

Before December 31, expect: `marketplace_open`, `driver_applications_open`, and `partner_applications_open` are `false`. `on_demand`, `shop`, and `routing_insertion` say `"enabled": false`. `driver_payouts` and `partner_payouts` say `"mode": "off"`. `closed_dates` has December 25 and January 1. `extra_pickup_days` has December 31 for `oc-newport-coast`.

## 5. The 10-minute check on an iPhone

Everything in Stripe **test mode**. Do it **Wednesday, December 30**, so there's a day to fix what you find.

**Set up by Tuesday night, December 29 (5 minutes)**

- You need one iPhone, two bags, a pen, and an account that's a driver, WashHQ, and admin. In the SQL editor: `update profiles set is_driver = true, is_washhq = true, is_admin = true where id = (select id from auth.users where email = '<your email>');`
- In the app, add a real **Huntington Beach** address, 92648. Its day is Wednesday, and pickups are booked by the day before.
- Book **two bags** for Wednesday, December 30, with card `4242 4242 4242 4242`, any future date, and any code.

**Wednesday**

| Minute | Do this | You should see |
|---|---|---|
| 0 | Close the app fully. Open it | Home in under 2 seconds, and nothing jumps |
| 1 | Orders, then your pickup, then **Bag tags** | Two codes. Write each on a bag |
| 2 | Account, **Notifications**. Turn on push | The iPhone asks. Say Allow |
| 3 | Account, **Admin**, Assign. Give the pickup to yourself | Your name on it, and a push |
| 4 | Account, **Drive**. Read the line above **Go online**, then tap it | The iPhone asks for location, "While Using" |
| 5 | **Accept route**, open the stop, **Start and get directions** | Apple Maps opens. Come back to the app: you're still online |
| 6 | Scan both bags, add a photo, and swipe to finish | The stop is done. The customer side says Picked up |
| 7 | **Go offline.** Account, **WashHQ**. Scan both bags in. Count 2 | "2 bags counted" |
| 8 | Account, **Customer**, Orders, the receipt | **$13.00**. Stripe's test dashboard shows the same payment, and a push arrived |
| 9 | Airplane mode. Close the app, and open it | Orders are still there, with "Offline" at the top |
| 10 | In Settings, set the largest text. Look at Home and Track. Then dark mode | Nothing is cut off |

Then book Newport: add an address in 92660. The first day offered is **Thu, Dec 31**, back **Mon, Jan 4**. December 25 and January 1 aren't offered. Cancel it.

**Five more minutes, for what's new**

| Do this | You should see |
|---|---|
| Store, tap **+** on two products, open the cart, and add laundry | One checkout, and two confirmations: the store order and the pickup |
| In that checkout, pay with `4000 0025 0000 3155` | A bank page. Tap Complete, and you're back in the cart screen, finished, by itself |
| Book a second pickup right after the first | Both are in Orders |
| Drive mode, airplane mode on, scan a bag and finish the stop. Airplane mode off | It sends within 15 seconds, photo included |
| Close the app. Send yourself an order update, and tap the notification | It opens that order, and Back goes Home |
| Store mode, **Products**, scan a barcode in a dim room | The light button works, and the count goes up |

**Stop and tell me if** the app closes by itself, a card won't save, the count doesn't match the charge, or no push arrives.

## 6. Thursday, December 31

1. **Wednesday, 6 PM.** Admin, Assign, Thursday. Every Newport stop has a driver. #165 has the suggested ZIP order.
2. **8 AM.** The driver goes online and accepts the route.
3. **Any trouble at a door:** the stop's **Problem?** button. It shows in Admin right away.
4. **End of day.** Admin, Assign: nothing is left from Thursday. In the SQL editor, this returns 0: `select count(*) from private.backend_errors where acknowledged_at is null;`
5. **Friday is closed.** Everything goes back **Monday, January 4**.

This is Stripe test mode, so these pickups are free. If you want to be paid for them, you need live keys first. That's step 6 of [app-store-submission.md](app-store-submission.md), and I don't recommend rushing it for one day.
