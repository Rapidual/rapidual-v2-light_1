# Same-Day Stores

The Shop tab. A customer orders from a real store, we buy it for them at a branch near their door, and a driver brings it the same day, often on the same trip as their laundry. It replaces the old Shop. The local-store portal still exists for stores, and customers don't see it.

**It's off.** Nothing here shows to a customer until step 5 below.

## How an order works

1. The customer orders. Stripe **holds** the estimate, plus a buffer, on their card.
2. Stripe tells our server the money is held. Only then does the order show in Admin, Account, Same-day orders.
3. Someone taps Start buying, fills the retailer's own cart, and types its total. The app says whether it fits in what we hold. If it doesn't, don't place it.
4. If something is out, tap It's out and offer something close. The customer sees both photos and says yes or skip. No answer in 20 minutes is a skip.
5. Buy it for pickup at the branch shown, then copy the receipt. Stripe charges **the receipt plus delivery**, to the cent, and releases the rest.
6. When the retailer says it's ready, tap It's ready for pickup. That makes the driver's two stops, on the laundry driver's route when it rides along.

The database enforces the order of these. There's no way to start buying before the hold, to log a receipt bigger than the hold, or to log one that doesn't add up.

**A red TEST ORDER box means no real money is behind it. Don't buy anything.** TestFlight uses Stripe's test key, so every TestFlight order has that box.

## Set it up

1. Deploy migration `0120` and the `same-day-checkout` function. It goes on after every lower number is merged or retired.
2. Admin, Account, Same-day orders, Retailers and items, **Add branches from a file**: `docs/same-day/branches.csv`. It has 35 branches near Newport Beach, from the retailers' own pages and store directories. 21 have no hours in it yet. Fill those in first. Hours were read in a holiday week, so check all of them.
3. Open each retailer and tap **It's right. Use it** on each branch you've checked. A driver can't be sent to one nobody confirmed.
4. **Add logos**: name each file after its retailer (`target.png`, `best-buy.png`) and pick them all at once. Without a logo, the retailer's name fills the tile.
   **Add items from a file**: our template is `docs/same-day/items-template.csv`, and an affiliate network's product feed works as it is. Then add photos: from the feed's links, from files named by SKU, or with the camera. An item can't go on sale without a photo.
5. Turn it on for yourself, then for everyone. In the Supabase SQL editor:

```sql
-- Only these people see it. Use the ids from Authentication, Users.
update app_settings set value = value || '{"testers": ["USER-ID"]}' where key = 'same_day';
-- Everyone.
update app_settings set value = value || '{"enabled": true}' where key = 'same_day';
-- Logos off, everywhere, right away.
update app_settings set value = value || '{"show_retailer_logos": false}' where key = 'same_day';
```

To take one retailer down, open it and tap Pause this retailer.

## The settings

All in `app_settings`, key `same_day`. No new build needed.

| Setting | Now | What it does |
|---|---|---|
| `order_from`, `cutoff` | 08:00, 16:00 | When people can order, Pacific |
| `minimum_cents`, `cap_cents` | 1500, 25000 | The smallest and largest order, before tax |
| `max_retailers` | 2 | Stores in one order |
| `delivery_cents` | 599 | Delivery on its own |
| `bundle_cents`, `bundle_detour_miles` | 399, 2 | Delivery with laundry, when the branch adds no more than this many miles |
| `estimate_tax_bps` | 775 | The tax estimate. They pay the receipt's tax |
| `buffer_bps`, `buffer_min_cents` | 1500, 500 | Held on top of the estimate |
| `ops_minutes` | 90 | Not started by then, the order ends and the hold goes back |
| `answer_minutes` | 20 | How long a swap waits for an answer |

## Which branch

`same-day-checkout` asks Routing to try each open, confirmed branch in the driver's day and picks the one that adds the fewest miles. Alone, that's the best loop from the depot. With laundry, it's the smallest detour on that trip. Routing's own files weren't changed.

## Pictures

Logos and photos are copied into our own storage, bucket `retail-assets`, so a retailer changing its site can't break one. A photo that doesn't load is asked for three more times. No retailer's file belongs in this repo, and `pnpm preflight:testflight` fails if one is added. The repo is public.

## What the numbers mean

Admin, Numbers, Same-Day Stores. Each one is counted from real orders, and the miles only from routes Mapbox measured from WashHQ's real address. A dash means nothing was measured. Test orders are counted only while there are no real ones, and it says so.

## Left out on purpose

- Medicine with an age or ID check. The importer refuses the ones it knows by name.
- Prescriptions. "Coming soon" takes names for a waitlist.
- Groceries, Amazon, and anything too big for a car.
