# January launch checklist

Everything ships off. This is the order to turn it on, and what each step needs first. Do one step, use it for a day, then do the next.

**Where the switches are:** Admin, Account, **Switches**. Each one says what it does and what's missing. The server won't turn on one that isn't ready. Turning one off always works, right away. "Try it myself first" turns it on for your account only.

## Step 1. Get everything onto the server

After the December 31 pickup is home.

- [ ] Say "merge" for the train, in the order in [#91](https://github.com/Rapidual/rapidual-v2-light_1/issues/91).
- [ ] Database: hosted is at 0095 after Monday. Run `python3 scripts/apply_migs.py --mode apply --check-only`. It should list 0096 through 0141 with no number missing. Then run it without `--check-only`. Back up first, the same way as [Monday's runbook](pilot-dec28-runbook.md).
- [ ] Functions: deploy all of them, with `npx -y supabase@2.122.1 functions deploy --project-ref iqnmpvxgdwoixfxmqhba`. Older versions of that tool can't read our files.
- [ ] Open Admin, Account, Switches. Everything says Off or Not ready.

## Step 2. See what's happening

| Turn on | Needs first |
| --- | --- |
| **Admin console** | Nothing |
| **War room** | Nothing. Try it yourself for a day |
| **Ask about this order** | War room, and someone answering 8 AM to 8 PM |
| **Order messages** | One test notification has reached a real iPhone |
| **Saved delivery details** | Nothing |

## Step 3. WashHQ's real address

Miles and CO₂ say "coming soon" until this is done. After it, they fill in by themselves. There's no switch, no new app, and no new website.

- [ ] In Google Maps, right-click WashHQ's front door. The first line is the two numbers you need.
- [ ] In the Supabase SQL editor, with your numbers and address:

  ```sql
  update public.depots set lat = 33.00000, lng = -117.00000, address_line = 'STREET, CITY, CA ZIP', is_placeholder = false, updated_at = now() where id = 'washhq';
  select public.washhq_confirmed();   -- should say true
  ```
- [ ] `ROUTE_DISTANCES_SECRET` is set, with its two Vault entries. [go-live-runbook.md](go-live-runbook.md), section 2, has the commands. This is the job that measures each night.
- [ ] **Impact card on Home** can go on now.

What people see next: Home still says "Soon" for CO₂ until a customer has had one trip that carried their laundry and a store order together, and the night after it. That's on purpose. A number shows only when a real route was measured. The website's home page changes from "Coming soon" to "Measuring" right away. A shared tracking link keeps saying "Coming soon" until that order's own route is measured, which isn't automatic yet.

## Step 4. The new app, then bag scanning

- [ ] Build and send the January app to TestFlight. Drivers and customers have one app now, so there's one build.
- [ ] **Every driver opens the new build.** TestFlight on each phone shows which one it has.
- [ ] Only then, **Every bag, into the car**. An older app can't scan bags in, so that driver couldn't start a return.

## Step 5. Money

- [ ] **Books.** Try it yourself. In Books, Costs, type what WashHQ charges for a bag, and Stripe's rate.
- [ ] Ask your CPA these four, from [books.md](books.md). Nothing files or pays by itself, so this can run alongside:
  - [ ] When we buy for a customer, is only the delivery fee our revenue? The books say yes.
  - [ ] Is delivery taxable when we buy and deliver? We collect nothing on it today.
  - [ ] Does the health stipend go on a driver's 1099?
  - [ ] Does Stripe file the 1099s, or do you?
- [ ] `stripe-watch`: set `STRIPE_WATCH_SECRET`, and `stripe_watch_secret` and `stripe_watch_url` in the Vault. [go-live-runbook.md](go-live-runbook.md), "Money watch", has the three lines.
- [ ] **Money watch.** Needs the war room and those secrets.
- [ ] Real cards are a separate evening: [app-store-submission.md](app-store-submission.md), step 6. TestFlight stays on test cards.

## Step 6. Same-Day Stores

- [ ] Upload the six logos and the starter items, with [logo-catalog-handoff.md](same-day/logo-catalog-handoff.md). Cursor has 71 starter items and an upload script ready in #248.
- [ ] Load `docs/same-day/branches.csv` in Admin, Same-day orders, Retailers and items.
- [ ] Check Friday's hours at two CVS stores, in [branch-hours.md](same-day/branch-hours.md). Every other launch store has its week. If you loaded the branch file before January 1, load it again.
- [ ] Tick the address, hours, and pickup spot for each branch you'll use.
- [ ] Put one retailer on sale. The switch stays "Not ready" until you do.
- [ ] **Same-Day Stores**, Try it myself first. Buy something small and deliver it to yourself.
- [ ] Give it to a few people on your team. This one is still a line of SQL, in [same-day-stores.md](same-day-stores.md), step 5.
- [ ] **Buyer list**, when someone else is buying.
- [ ] **Same-Day Stores**, for everyone.

## Step 7. Tracking links, then tips

- [ ] Supabase secret `TRACKING_LINK_SECRET`: 32 random characters or more. `openssl rand -hex 32` makes one.
- [ ] On the website: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. Build it again.
- [ ] **Tracking links.** Share one of your own and open it on another phone.
- [ ] **Tips on tracking links.** It's a switch of its own, because it takes money. The website's key and the server's have to be the same kind: both test, or both live. Tip once with `4242 4242 4242 4242` while it's still test. [tracking-links.md](tracking-links.md) has two more cards to try.

## Step 8. When there's someone on the other end

| Turn on | Needs first |
| --- | --- |
| **Buildings** | Saved delivery details on for everyone, a building added with someone at its desk, and its manager's yes |
| **Email for each step** | Email keys in Supabase: [notifications.md](notifications.md) |
| **Founder digest** | Nothing. It writes up the day from real orders |
| **Local store tools** | A local store that has signed the seller terms |

## Not on this list

On-demand, driver payouts, store payouts, and Prop 22 pay wait on a lawyer. [go-live-runbook.md](go-live-runbook.md) has each one. The App Store has its own page: [app-store-submission.md](app-store-submission.md).

## If something goes wrong

Turn it off in Switches. Nothing is deleted, and an order already on its way finishes. The switch shows who changed it last, and when.
