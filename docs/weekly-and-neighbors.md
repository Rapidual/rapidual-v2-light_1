# Weekly pickups, and neighbors

Migration 0126. Two switches, both off: `autopilot`, and `referrals` from migration 0087.

## Weekly pickups

In the app: Account, **Weekly pickups**. It takes the place of "Usual pickup day" for anyone it's on for.

1. They pick a day and time we already run at their address, the number of bags, and see the card. The screen says in one paragraph what they're agreeing to: how often, today's price, which card, and how to stop. We keep those words and the time they agreed, on their plan.
2. Two days before each pickup, after 9 AM, it books itself and tells them. An earned credit goes on by itself.
3. The day before, after 4 PM, it reminds them. If they've asked for offers and a live store is on the way, the same message mentions adding something for $3.99. There's never a second push for it.
4. **Skip this one**, **Pause** for 1, 2, or 4 weeks, **Change it**, and **Stop** are all on that screen. Skipping or pausing takes a booked pickup off, until a driver has it.

Nothing is charged until WashHQ counts the bags. It's the same pickup, price, and receipt as one booked by hand.

It never books over an unpaid order, on a closed day, on a day they already booked, or after their address is removed. When it can't book, it says why, once.

The words are written to fit California's automatic renewal law: clear terms next to the button, a yes to those terms, a message that says so, and stopping in the same place they started. **Have counsel read the screen before turning it on.**

```sql
update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'autopilot';
update app_settings set value = value || '{"enabled": true}' where key = 'autopilot';
```

The job is `autopilot` in pg_cron, every ten minutes. It works from 9 AM to 8 PM.

## Neighbors

Account, **Share with a neighbor**. The new neighbor gets money off their first pickup. The person who sent them earns a credit only when that first laundry is home **and** paid for.

No credit when it's the same home, the same phone number, or the same card on two accounts, or past the limit for one person (20). The card check uses Stripe's fingerprint for a card, noted when a card is saved for a pickup. It can't be turned back into a card number. If we never saw one, the credit waits in Admin, **Neighbors**, for a yes or no. Who decided is kept.

Admin, **Neighbors** shows what credits cost, how many neighbors really had laundry done, how many live within half a mile of whoever sent them, and stops a day in each ZIP now against the four weeks before.

```sql
-- Both amounts are in cents, and it stays off without them.
update app_settings set value = value || '{"enabled": true, "friend_cents": 500, "credit_cents": 500}' where key = 'referrals';
-- Once rapidual.com is up with this release: a link goes out with the code.
update app_settings set value = value || '{"link": "https://rapidual.com/r/"}' where key = 'referrals';
```

`rapidual.com/r/CODE` is in `apps/web`. It shows the code and how to get the app. It says nothing about who sent it.

## Deploy

`stripe-setup-laundry` notes the fingerprint. Without its new version everything works, and every neighbor credit waits for a person.

## Undo

Turn the switches off. Pickups already booked stay booked. `supabase/rollbacks/0126_autopilot_and_neighbors.sql` removes the plans and leaves credits already given.
