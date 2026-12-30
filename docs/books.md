# Books

Migration 0132. Off until `books` says on. Admin, Account, **Books**.

## Ours, and not ours

| Ours | Not ours |
|---|---|
| Laundry, trip and night fees, store delivery, commission from local stores | What we spend at a store for a customer, its sales tax, and tips |

A $47.09 store order with $3.99 delivery is $3.99 of revenue. The other $43.10 is kept in **Customer store purchases**. The charge puts it in, the store's receipt takes it out, and it should come to zero.

## What an order made

An order counts the day it's back at the door.

```
our revenue       list price + trips + delivery + commission − discounts
− refunds         through the app, in Stripe, or by hand
− Stripe          its own fee for each charge, the tip's too. Before we have it, the rate under Costs
− driver          pay for the order's stops, and its part of that day's miles
− Prop 22         its part of the 14-day top-up. An open period counts what it would come to today
− washing         counted bags × the cost under Costs
− store overage   only when a receipt came to more than we charged for it
= profit
```

Shares split to the cent, so the orders add up to the driver ledger exactly.

**Nothing is guessed.** A missing cost leaves the profit blank and says which one: bags not counted, card not paid, no wash cost, no Stripe fee, no driver pay for a stop, no store receipt, or a charge that isn't the sum of its parts.

A route's profit is each order's, split evenly over the stops it took, less that day's driver. Health stipends and what we pay building partners aren't on an order. Stipends are in the journal. Partner payments are in Partner codes, and your CPA books them from your bank.

## The files

| File | What it is |
|---|---|
| Journal | One entry a day, by account, in the columns QuickBooks Online imports: Journal No, Journal Date, Account, Debits, Credits, Description. Make the accounts in QuickBooks first, with the same names |
| Every entry | Each debit and credit, with the order and the reason |
| Profit by order | One line an order. No names, phones, or addresses |
| 1099 file | One line a driver, with names. Send it only to your CPA |

Every event balances. One that doesn't add up puts the difference in **Needs a look**, and the screen says so. Only Stripe's own fees are booked, never the rate.

## Accounts

| Account | Kind |
|---|---|
| Laundry revenue, Trip and night fees, Delivery fees, Store commission | Income |
| Cancel fees | Income. The driver gets it back as Driver pay |
| Discounts: promo codes, neighbor credits, partner codes | Less income |
| Refunds: laundry, store orders | Less income |
| Driver pay, Prop 22 top-ups, Driver health stipends, Stripe fees | Expense |
| Stripe clearing | Money at Stripe |
| Customer store purchases | Owed. Should come to zero, except sales tax a local store order collected |
| Tips owed to drivers, Owed to drivers, Owed to local stores | Owed |
| Purchases card | The card we buy with |
| Laundry still to collect | Clears itself when a pickup takes two charges |
| Needs a look | Should be zero |

## 1099s

It counts what was **sent** to a driver from January 1 to December 31, Pacific time, not what they earned. The limit for 2026 is **$2,000**. The code had $600, which was right through 2025. California uses the same number. Sources: [IRS instructions](https://www.irs.gov/pub/irs-prior/i1099mec--2026.pdf), [FTB guide](https://www.ftb.ca.gov/file/guide-to-information-returns-filed-with-california.html).

From 2027 the IRS moves it with inflation. Add the new number when it's out:

```sql
insert into private.tax_limits (year, nec_cents, source) values (2027, <cents>, '<IRS page>');
```

Tips are shown apart because the 2026 form asks for them apart. We never store a tax ID. Stripe collects it when a driver sets up payouts.

## Ask your CPA

1. Is buying for a customer an agent's purchase, so only delivery is revenue? The books assume yes.
2. Is delivery taxable when we buy and deliver? Nothing is collected on it today.
3. Does the health stipend go on the 1099? It's in the total, and shown apart.
4. Does Stripe file the 1099s, or do you?

## Turning it on

1. `update app_settings set value = value || '{"testers": ["YOUR-USER-ID"]}' where key = 'books';`
2. Books, Costs: what WashHQ charges for a bag, and Stripe's rate, with where each came from.
3. The day Stripe moves to real money, tap **Real money starts today**. Until then every file has TEST in its name.
