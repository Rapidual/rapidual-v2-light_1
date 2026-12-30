# Money watch

Migration 0133. Off until `money_watch` says on. It's the **Money** tab in the war room, so `ops_room` has to be on too.

Every ten minutes the database asks `stripe-watch` to look at payments that could be stuck. It copies down what Stripe says, and never charges or refunds.

| What we flag | When | What you can do |
|---|---|---|
| A card hold ends soon | Within 24 hours of the day Stripe gives, or six days when it gives none. Urgent at 6 hours | Count the bags or finish the store run |
| A hold ended before we charged it | We say held, Stripe says canceled | Call them, then say what you did |
| We're holding money we don't need | The order is over, and Stripe still has the hold after 30 minutes | Let the hold go |
| Stripe charged a different amount | What Stripe took isn't what we wrote down | Open it in Stripe, then say what you did |
| Stripe charged a card, and our record says it didn't | 30 minutes later, still | Same |
| The charge doesn't match the receipts | A store order's items and tax aren't what the receipts add up to | Same |
| A refund didn't go through, or is taking too long | Failed, or an hour with no answer | Send it again. It's the same refund, so it can't go twice |
| Refunds don't match Stripe | Someone refunded in Stripe, or one never landed | Say what you found |

- **Letting go is checked twice.** The database says yes only when the order is over. Then the function looks at Stripe first. If the card was charged, it stops.
- **"It's handled" isn't forever.** If the numbers change, it comes back. A hold that's ending or left over can't be put away with a note.
- **Urgent ones notify every admin once.**
- It also fills in Stripe's real fee for Books.

## Turning it on

1. Deploy `stripe-watch`.
2. `supabase secrets set STRIPE_WATCH_SECRET="$WATCH"`, and in the vault, `stripe_watch_secret` with the same value and `stripe_watch_url` with the function's address.
3. Admin, Account, Switches: **War room**, then **Money watch**.

Without step 2 the button still works, and the ten-minute check leaves an alert instead of failing quietly. No webhook changes.
