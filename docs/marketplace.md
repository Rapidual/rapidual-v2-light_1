# Marketplace: local stores, delivered today

**Customers don't see this anymore.** Same-Day Stores took over the Shop tab ([same-day-stores.md](same-day-stores.md)). The store portal, its tables, and its functions are still here, switched off, for when local stores come back.

Updated December 25, 2026. Nothing here has been offered to a store. No store below has been contacted.

## What a shopper sees

A local store shows in Shop only when it's an approved partner with its own catalog. Until the first one signs, Shop says stores are coming and asks which one people want. A big store's name shows only after an admin approves it in Admin, Stores, Selling. It links to that store's own site. Nobody is approved to start. Nothing is ever seeded.

## What gets built, in order

| Slice | What it does | Status |
|---|---|---|
| 1. Suggest a store | Shoppers ask, Admin sees who is most wanted | #117 |
| 2. Stores and products | Partners, stores, hours, products, approval, search, and a reader for CSV and Shopify files. No screens yet. | #118 |
| 3. Shopping | Store pages, product pages, "Open now", one cart across stores within 5 miles of each other. No ordering yet. | #133 |
| 4. Checkout | A hold when they order, a charge after the store confirms, refunds for what's missing. Off, and no ZIP can order until its tax rate is set. | #134 |
| 5a. The store's side | Apply, hours, days off, products by file or by hand, answering orders, and an admin review. It's a mode in the same app, on phones and the web. | #135 |
| 5b. Paying stores | What each store earned after commission, refunds that say whose fault it was, and weekly payouts through Stripe Connect. Off. | #136 |
| 5c. Beating Amazon on the same day | See the next section. Part of the `shop_plus` switch, off | #181 |
| 6. Catalog sync | Shopify and Square first, then WooCommerce and Clover. The store signs in and allows it. | Needs developer accounts |

Slices 2 to 5 stay behind a flag until a real partner is approved.

## Why shop here and not Amazon

| What a shopper wants | What they see |
|---|---|
| It today | "Order by 5:00 PM, get it today" on every store, product, and cart that can make it. It comes from the store's real hours and our cutoff, and it's gone the minute it stops being true |
| To know it's there | "At your door today," a page of things in stock right now at stores that are open. One from each store before a second from any, so a small shop isn't buried |
| A gift, done | A note the store writes on a card, until they pack |

| What a store wants | What they get |
|---|---|
| Stock that's right, without a computer | Count stock: scan the barcode, set how many, scan the next. A scanner gun works too. A new code is remembered the first time |
| To know what to buy | "Nobody has these yet": what three or more shoppers searched for and couldn't find. Never who |
| To know if it's working | This week next to last week: orders, sales, how fast they answer, and how often they had it |

**Not built, and why.** A link or QR code a store can put on its door needs rapidual.com to open the app, which needs a file on that site. It's worth doing before the first store goes live.

## One cart, one checkout

- **Add from anywhere.** Every product has the same button: in the shop, in a store, in search, in favorites. One tap adds it. The same spot then adds another or takes one out.
- **Laundry goes with it.** The cart offers a pickup at the same address, on the first open day, and only when one is really open. The store order is placed first. Its page then books the laundry and says how that went. If the card for the laundry doesn't go through, the store order is untouched and one button tries again.
- **Two amounts, never added together.** The store order is held now. The laundry is an estimate, paid after we count the bags.
- **What they searched for** stays on the phone, six at most, with a Clear button. Signing out removes it.

## How a store goes live

1. The owner applies, adds the store and its hours, and uploads a file of products. They can add a photo to each one from their phone. A new file with no photo keeps the one they added.
2. Every row is checked. One bad row stops the upload, and the message says which line to fix.
3. New products wait as drafts until the owner publishes them. Later uploads change prices and stock right away, and keep hidden products hidden.
4. An admin approves the partner, then the store. A live store that changes its name or address is looked at again.
5. Shoppers see it once the marketplace is on. Pausing a partner takes its stores and products down at once.

## How an order works

1. The shopper sees one total: items, $5.99 delivery, and sales tax. Their card is held for that. Stores hear about it only once the money is held.
2. Each store has 30 minutes to say what it has. A store that doesn't answer is left out.
3. When every store has answered, the shopper is charged for what's coming, never more than the hold. If nothing is, they pay nothing.
4. Canceling is free until a store has packed something.
5. Paying puts the order on a driver's route: one stop at each store, then the shopper's door. The admin sees who it adds the least driving for and picks. The whole order moves together.
6. The shopper sees it on its way, then delivered, only when the driver confirms. A miss waits for an admin, who sends it out again or closes it.
7. An admin can refund items later. The tax comes back with them, and so does delivery when nothing is left.
8. Stores are paid every Monday for the week before: their items, less our commission. The first 60 days are free. A refund comes out of the store's pay only when it was the store's fault.

A store sees what to pack. It never sees who ordered or where it goes.

## Decisions for the founder

| Decision | My default | Why |
|---|---|---|
| Commission | 15% of items, no monthly fee, nothing for the first 60 days | DoorDash lists 15%, 25%, and 30% for delivery. Matching its lowest is easy to explain. |
| Delivery fee | $5.99 | See the math below |
| Smallest order | $25 | Under that, one trip loses money |
| First kinds of store | Gifts, kids' clothing, party supplies, flowers, and books | Light, fits beside laundry bags, and often needed today |
| Not at launch | Alcohol, tobacco, prescriptions, hot food, furniture | Permits, ID checks, or won't fit |

**The math on a $40 order.** 15% is $6.00, plus a $5.99 fee, is $11.99. Card fees at 2.9% + $0.30 on $45.99 are about $1.63. A driver on a trip of its own costs at least $8.00 at the on-demand rate, which leaves about $2.36. On a $25 order it leaves about $0.54. The profit is in batching: a store stop added to a laundry route doesn't need its own trip.

**Ask an accountant before slice 4.** California generally makes the marketplace, not the store, collect and pay sales tax on what it sells for others. That would be Rapidual.

## Who to talk to first

Two streets come first because one driver can stop at several stores in one pass, and both are in launch ZIPs. The addresses come from a 2022 shopping guide, and one shop also shows in a November 2026 list. **Check that each is still open before you visit.**

**Westcliff Drive, Newport Beach (92660)**

| Rank | Store | Sells | Address |
|---|---|---|---|
| 1 | Open House Gifts | Housewarming and hostess gifts | 1733 Westcliff Dr |
| 2 | The Red Balloon | Women's and children's clothing | 1701 Westcliff Dr |
| 3 | Urban Gardener | Flowers and gifts | 1811 Westcliff Dr |
| 4 | Olivia's | Home decor and gifts | 1747 Westcliff Dr |

**East 17th Street, Costa Mesa (92627)**

| Rank | Store | Sells | Address |
|---|---|---|---|
| 5 | Where's the Party | Party supplies, cards, gifts | 270 E 17th St |
| 6 | Slow Goods (also listed November 2026) | Bags, stationery, home goods | 234 E 17th St #114 |
| 7 | Mama Bijoux | Gold and diamond jewelry. High value, so settle insurance first. | 234 E 17th St #203 |
| 8 | Surfside Sports | Surf, snow, and skate gear | 233 E 17th St |

**Next:** Marine Avenue on Balboa Island, where Blue Atlas Marketplace (321 Marine Ave) sells gifts and books.

A store that customers ask for in the app should move ahead of this list. **Admin, Stores** shows them, most wanted first.

Sources:
- [Newport Beach Shopping Guide, The Scout Guide](https://thescoutguide.com/newport-beach/editorial/newport-beach-shopping-guide/)
- [15 Must-Visit Small Businesses, Travel Costa Mesa](https://www.travelcostamesa.com/blog/shop-unique-support-local-15-must-visit-small-businesses-in-costa-mesa/)
- [DoorDash pricing](https://merchants.doordash.com/en-us/products/pricing)
