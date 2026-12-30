# Partner codes

Migration 0131. Off until `partner_codes` says on.

A code for a building, a concierge, a business, or a campaign. Admin, Account, **Partner codes**.

## What a code can do

| | |
|---|---|
| Takes off | 5 to 50 percent, or $1 to $25, off the bags. Never tips or trips |
| Who | First pickup only, or anyone once each |
| Limit | How many people, or none |
| Ends | After a day, or never |
| The amount | Can't change once it's made. Stop it and make another |

A card is never charged under $0.50, the least Stripe takes.

**Codes work on scheduled pickups.** "Pick up now" doesn't take codes, and never has.

## Why the price is always the same

The customer types `COAST`. The order keeps `P15-COAST`. The terms are in the code, so everything that prices an order gets the same answer from it: the total before they book, the charge after WashHQ counts, a retry, the receipt, and a refund for a wrong count. The database writes that form, and refuses one it didn't write, so nobody can type `P50-COAST`.

Stopping a code, or its last day, never changes a pickup that's already booked.

The database checks all of it again as the pickup is booked, with the code's row held, so two people can't both get the last one.

## The report

| Number | How it's counted |
|---|---|
| New customers | Their first order, with this code, once it's paid |
| Taken off | What the code took off paid orders |
| Cost for each | What it took off new customers' orders, plus what we paid the partner, over new customers. A dash until there's one |
| Came back | Had another paid order later |
| Doesn't match | Paid orders where the code's price, the order's amount, and what Stripe charged aren't all the same. Zero is right |

"What we've paid" is typed by hand. The app doesn't pay partners. Test-mode orders count while Stripe is in test mode, so start real codes after the move to real money.

## Turning it on

1. Apply 0131.
2. Deploy `quote-laundry`, `stripe-record-bag-count`, `stripe-retry-laundry`, and `resolve-bag-count` from the same commit. **An older one doesn't know these codes, and would charge full price.**
3. Set `partner_codes` to on for one tester. Book, count, and check the receipt.
4. Then for everyone.

To turn it off, stop each code in Admin, or turn off `partner_codes`. Booked pickups keep their price. Don't roll back 0131 with codes in use.

## Apple Pay

Also in 0131: `apple_pay`, off. A build made with `EXPO_PUBLIC_APPLE_PAY=1` asks it before each payment. Off, slow, or refused by Stripe, the same sheet opens with cards. That makes it something you can turn off without a new build. The steps at Apple are in [go-live-runbook.md](go-live-runbook.md), section 7, and `pnpm pilot-preflight` checks each part it can see.
