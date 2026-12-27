# Two of the same thing at once

`scripts/race-chaos.py` opens real connections and lets them go at the same instant. Sixteen races, 12 rounds each, on every PR. It needs a fresh local database and leaves its rows behind:

```bash
supabase db reset --local && python3 scripts/race-chaos.py
```

| Race | What has to be true after |
|---|---|
| `tap`, `tap-code`, `tap-shop` | Four copies of one tap are one pickup or order, one hold, and the same answer |
| `limit` | Twelve people reach for a code's last 5 uses, on pickups now, scheduled ones, and stores. Exactly 5 get it |
| `own` | One person can't use a code twice by being quick |
| `swap` | Yes, no, and the clock land together. One answer, and whoever's buying hears it once |
| `ask`, `run` | Two buyers can't both ask a customer, or both buy an order |
| `cancel`, `receipt` | Canceled or bought, never both. One worker takes the money, once |
| `hold`, `event` | Stripe's messages twice, late, and out of order change nothing |
| `refund` | Together, refunds never pass what was paid |
| `tip`, `tip-paid`, `tip-two` | The app and two links can't both tip. The driver is paid once, however often we hear it, and an extra charge goes back |
| `question`, `weekly` | Sent twice is saved once, and nobody hears that it failed |
| `route` | Two drivers accept the same stops. One has all of them |

Two drivers and one pickup is `scripts/test-dispatch-race.sh`. A lost answer from Stripe is in `qa/on-demand/payments-e2e.mjs` and `qa/shop/checkout-e2e.mjs`. A phone with no signal is the `no-signal` flow in [ui-tests.md](ui-tests.md).

## What it found, fixed in 0137

- The same pickup or store order sent twice with a code: the second copy said "You already used that code," about itself.
- A refund the bank turned down could be sent again after the money went back another way. Our books would show more going back than was paid. Stripe would have said no.
- A customer who answered a second too late ended the question, and the buyer was never told.
- A question sent twice over bad signal was saved, and still said it failed.
