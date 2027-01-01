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

1. Deploy migrations `0120` through `0123`, and the `same-day-checkout` and `copy-item-photos` functions. It goes on after every lower number is merged or retired.
2. Admin, Account, Same-day orders, Retailers and items, **Add branches from a file**: `docs/same-day/branches.csv`. It has 85 branches near Newport Beach: 35 for the six launch retailers, and 50 for fourteen more that stay off.
   Every branch has its own spot, from two public maps: the Census Bureau's address file, and OpenStreetMap (© OpenStreetMap contributors). The `placed` column says how we know:

   | `placed` | Branches | What it means |
   | --- | --- | --- |
   | `both` | 60 | OpenStreetMap has that store there, and the Census has the address there |
   | `address` | 11 | Only the street address is matched. It can be a door or two off |
   | `map` | 11 | OpenStreetMap has the store. The Census doesn't know the address |
   | `store` | 1 | The retailer's own page |
   | blank | 2 | Its address was wrong and is fixed: Nordstrom Rack in Tustin, and Big 5 in Irvine. Loading the file finds the spot from the address |

   **None of that counts as checked.** The branch card says which kind it is, and no driver is sent until a person ticks the address, the hours, and the pickup spot. 23 of the 85 have no hours in the file, and one more is missing its Sunday. [branch-hours.md](same-day/branch-hours.md) has each one's number, phone, and what to ask.
3. **Check the branches**. Each one is three lines: address, hours, and where the driver picks up. Compare them with the store's own page, one tap away, and tick each line. Tap Change to type in hours or fix one. Then tap **Use this branch**. A driver can't be sent to one that isn't fully ticked, and a changed line has to be ticked again.
4. (By script or from the dashboard instead: [logo-catalog-handoff.md](same-day/logo-catalog-handoff.md) has every rule.)
   **Add logos**: name each file after its retailer (`target.png`, `best-buy.png`) and pick them all at once. Without a logo, the retailer's name fills the tile.
   **Add items from a file**: our template is `docs/same-day/items-template.csv`, and an affiliate network's product feed works as it is. You see what's ready, what we won't sell and why, and what needs fixing. Save, and each linked photo is copied into our storage. Then you see the shelf the way a shopper would, and put it on sale. An item can't go on sale without a photo. For one with no link, use a file named by its SKU, or the camera.
5. Turn it on for yourself, then for everyone: Admin, Account, Switches. To give it to a few people first, or hide the logos, use the Supabase SQL editor:

```sql
-- Only these people see it. Use the ids from Authentication, Users.
update app_settings set value = value || '{"testers": ["USER-ID"]}' where key = 'same_day';
-- Everyone.
update app_settings set value = value || '{"enabled": true}' where key = 'same_day';
-- Logos off, everywhere, right away.
update app_settings set value = value || '{"show_retailer_logos": false}' where key = 'same_day';
```

### The other fourteen retailers

Walmart, Costco, Kohl's, Nordstrom, Nordstrom Rack, Macy's, Ulta, Lowe's, Harbor Freight, Apple, REI, Bass Pro, Big 5, and Walgreens are loaded and off, under Later. None can go on sale until you open it and tap **Add it to the launch**, and then it needs a checked branch and items, like the rest.

### What to know about the branch file

- Each line says where it came from. Hours are in the file only when the retailer's own site showed its normal week. 23 lines have none: 11 at launch stores (eight Target, three CVS) and 12 of the rest. Target's had come from a store directory, and Target's own pages disagreed with some of them, so they're out until someone calls. [branch-hours.md](same-day/branch-hours.md) is the call list. Sephora at Irvine Spectrum is missing only Sunday, so it loads as closed that day.
- Pickup notes are a starting point, often the retailer's usual setup, not something seen at that branch. Check each one on the first trip.
- A line with no lat and lng is put on the map from its address when you load it.
- Costco needs its own membership, and most of what it sells can't be ordered for pickup.

To take one retailer down, open it and tap Pause this retailer.

**Buying for several orders at once:** see [buyer-queue.md](buyer-queue.md).

## For people who come back

Off until `saved_details` says on. It works for laundry too, so it has its own switch:

```sql
-- One person.
update app_settings set value = value || '{"testers": ["USER-ID"]}' where key = 'saved_details';
-- Everyone.
update app_settings set value = value || '{"enabled": true}' where key = 'saved_details';
```

- **At the door.** Account, Addresses, At the door: gate, guard, valet, doorman, or concierge, a gate code, the best spot, and laundry choices. Every order to that address starts with them, however it was booked. A pickup already booked gets them too. The driver reads them on the stop, WashHQ on the bag. The gate code is wiped from the stop and the order when the stop is done.
- **Order again.** Puts an earlier order back in the cart at the price they paid then. The cart says what's gone and what changed price. With a laundry trip coming, the lower delivery is chosen already, and the server still checks that the store is on the way.
- **Favorites.** A heart on each item, and a row at the top of Shop.
- **One receipt.** Laundry and the store's receipt on one page, with a total when both were charged. Save or send it from the phone's share sheet.
- **How it went.** One tap. One or two stars goes on the Reports list and tells every admin. So does a problem with a store order, with the items named and a photo.

The laundry choices are only what WashHQ does: regular or no scent, cold or warm, and hang dry. The database refuses anything else. [WashHQ's bench](washhq-bench.md) shows them.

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

Logos and photos are copied into our own storage, bucket `retail-assets`, so a retailer changing its site can't break one. A photo that doesn't load is asked for three more times. `copy-item-photos` copies them. It turns away a broken link, anything that isn't a JPEG or PNG, anything under 300 pixels or over 5 MB, and long strips. Every photo sits whole in the same white square, so none is cropped or stretched. It only asks public https sites, never an address inside a network. A changed link is copied again, and the old photo stays up until it is. A photo we took ourselves is never replaced by a link. No retailer's file belongs in this repo, and `pnpm preflight:testflight` fails if one is added. The repo is public.

## What the numbers mean

Admin, Numbers, Same-Day Stores. Each one is counted from real orders, and the miles only from routes Mapbox measured from WashHQ's real address. A dash means nothing was measured. Test orders are counted only while there are no real ones, and it says so.

**Take it with you**, under those numbers, makes a file from the same days: orders as a CSV, routes as a CSV, or everything as JSON. Only orders that were delivered and charged, and only measured routes. Real and test money are never in one file, and its name says which. It has no names, addresses, or phone numbers. Routes stay empty until WashHQ's real address is set.

`docs/same-day/benchmark.md` is something else: made-up days that estimate what combining saves. None of it is in the app.

## Left out on purpose

- Prescriptions, medicine with an age or ID check, alcohol, tobacco, CBD, weapons, spray paint and fuel, groceries, anything over 40 pounds, and anything too big for a car. The database refuses them by name, category, and weight, whoever sends the file. It works from words, so look over a new file too: a name it has never seen can get past.
- Prescriptions. "Coming soon" takes names for a waitlist.
- Amazon.
