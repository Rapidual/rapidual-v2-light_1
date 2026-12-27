# Tracking links, and tips on them

A customer can share a delivery with anyone. The link opens `/track/<token>` on the website, with no sign-in. It shows the stage, a first name, the city and zip or the street, whichever they chose, and the driver's first name. Once the delivery is home, whoever has the link can tip the driver and rate the delivery.

Off until `public_tracking_links` is on.

## Tips

- $1 to $100, on their own card. Quick picks are $2, $4 and $6.
- All of it is the driver's, the one who finished the drop-off. The page never says who that is, and the server never asks it.
- One tip for each delivery, whether it comes from the app, this link, or another link to the same order.
- The card is typed into Stripe's own form. We never see the number, and we keep no name, email or card detail.
- The link that paid shows the amount, the time, and a receipt number. Any other link only says the delivery has its tip.

| What happens | What they see |
|---|---|
| Ready | Three amounts, and Other |
| Paying | "Sending $6.00 to Maria…", and the button is off |
| The bank asks if it's them | The bank's own check, then paid or not |
| Paid | You tipped $6.00, with a receipt |
| The card says no | Why, if they can fix it. Nothing was charged. The form stays |
| The line drops | It asks again by itself, then "We're still checking. Don't pay again yet." |
| Already tipped | This delivery has its tip |
| Five cards said no today | Too many tries, and our number |
| The link ended or expired, the order was canceled, or the account was deleted | The link's own page says so. The server refuses the tip |
| Tips or links are off | No tip section, or "Public tracking is not open yet" |

## How it's kept to one

1. The page sends an amount, the token, and an id for this tap. The server works out the order and the driver from the token.
2. `reserve_tracking_tip` saves a place, one at a time for each order. A second tap, another link, and the app all wait or hear it's done.
3. Our function charges it with an idempotency key made from that place. Asked again, Stripe gives back the same payment.
4. `settle_tracking_tip` pays the driver when Stripe says `succeeded`, for the same amount. The page's answer and Stripe's message both land here, in any order, as often as they like. The driver is paid once.
5. If a card we'd given up on goes through after another did, the second is sent back.

A link takes a few tries a minute. A delivery takes five cards that say no in a day. One connection takes eight that say no, or 20 tips, in a day. What we keep to count that is a hash, for seven days.

## The money

Tips go in `private.tracking_tips`, on the driver's ledger with their next payout, on their earnings screen, and in the books under **Tips owed to drivers**. The Stripe fee is ours. If you refund one in Stripe, the driver keeps it, and the books show what it cost us. To hear about a refund made in Stripe's dashboard, the webhook endpoint needs `charge.refunded` in its events. It isn't one of the five we ask for today.

## Turn it on

1. In Supabase, set the secret `TRACKING_LINK_SECRET`, 32 random characters or more. Changing it later ends every link.
2. On the website, set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, and build it. The publishable key has to match the server's `STRIPE_SECRET_KEY`: both test, or both live. Without it the page works, with no tip section.
3. Deploy `public-tracking` and `stripe-webhook`. The webhook endpoint in Stripe stays as it is.
4. In the Supabase SQL editor:

   ```sql
   update app_settings set value = value || '{"enabled": true}' where key = 'public_tracking_links';
   -- To keep the links and stop only the tips:
   update app_settings set value = value || '{"tips": false}' where key = 'public_tracking_links';
   ```

To stop, turn it off. Nothing new is taken, and a tip already on its way still reaches the driver.

## Tests

- `supabase/tests/0140_tracking_tips.sql`: every rule above, in the database.
- `node e2e/tips-local.mjs --pictures`: the real page in Chrome, the real functions, and a fake Stripe. Pictures land in `ui-results/tips`.
- `python3 scripts/race-chaos.py --only tip,tip-paid,tip-two`: the app and two links at once, and Stripe's messages twice and late.

Stripe's own card form can't run in these. Try it once in test mode with `4242 4242 4242 4242`, `4000 0000 0000 9995` (no money), and `4000 0025 0000 3155` (the bank asks).
