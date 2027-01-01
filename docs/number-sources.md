# Where every number comes from

Every number a customer or a driver applicant can see, and what's behind it. A number has to be one of these:

- **Real**: read from our database or Stripe for that person, that order, or that place.
- **Setting**: a rule the server enforces. Change it there and the app follows.
- **Approved estimate**: worked out from published figures, and approved by Thomas.

If a number isn't known yet, the app says so or leaves it out. It never fills in a guess or a zero.

## Numbers the app works out

| Where | Number | Source |
|---|---|---|
| Home | Bag price, estimated cost, "Falls to" | Setting. The price ladder, `packages/utils/src/ladder.ts`. The server charges from the same file |
| Home | "You usually send 3", "You usually book Tuesdays" | Real. The customer's own pickups. Needs 3 pickups, and a day needs half of them |
| Home | Pounds of CO₂ | Real, and only after a measured route with the real WashHQ address. **Until then: "Soon"** |
| Home | Water, power, minutes, Total Cost Savings, Real Order Price | Approved estimate. `packages/utils/src/sustainability.ts`, explained in `SOURCES.md` and behind each ⓘ |
| Home | Last order amount and date | Real. `orders` |
| Home | Points | Real. The points ledger. Hidden at zero |
| Home | Unread count | Real. `notifications` |
| Home, For you | "Save $1.00 per bag" | Setting. The ladder |
| Home, For you | Store you use most | Real. Needs 2 orders from it |
| Home, For you | Offers | Setting. `quote-laundry` sends only offers this person can use |
| Home, impact card | Shared trips, miles, pounds of CO₂, and Orange County's totals | Real. `impact_story`: finished stops and `route_day_distances`. Miles only from a day measured by Mapbox, with the real WashHQ address. If Mapbox didn't answer, an estimate, called one, and never in a total (0143). Everyone's needs 5 households. Ops sees each row in Impact numbers |
| Impact | Bags washed | Real. WashHQ's counts |
| Impact | Store stops, dual route days | Real. Finished stops |
| Impact | Miles saved, kg of CO₂ | Real, and only after a measured route with the real WashHQ address. **Until then: "coming soon"** |
| Impact | 400 g per vehicle mile | Published. US EPA, EPA-420-F-23-014 |
| Booking | Days, windows, return day, closed days | Real. `available_pickup_days`, `closed_dates` |
| Booking, Account | "Monday to Friday, 8 AM to 6 PM" and the window names | Setting. `pickup_windows`. The words are in `serviceWeek.ts`, and a test keeps them the same as the windows |
| Booking | Total, promo discount | Setting. The ladder and the server's promo quote |
| Weekly pickups | "at least 7 days before" a higher price | The law. Business and Professions Code 17602(g). The server gives 8 |
| Driver, Health stipend | Hours, levels, dollars | Real hours from `engaged_days`. The law's 15 and 25 hours, and 82% of the premium Covered California publishes, in `private.health_premiums` |
| Pick up now | Trip fee, night fee, bag limits | Setting. `on_demand` |
| Pick up now | How long we look, how long a driver waits, free cancel time | Setting. `on_demand_rules()`. **Were typed into the app** |
| Pick up now | Cancel fee | Real. `cancel_quote` for that pickup, asked at that moment |
| Pick up now, Home | "in about 12 min", before asking | Real. Live drive time for the soonest online driver, from `quote-pickup-eta`. Nothing shows without it |
| Track, Pick up now, store order | "About 4:20 PM", "3 stops before yours" | Real, to the nearest five minutes. The routing engine's plan for that driver, under 45 minutes old, from Mapbox drive times. Its straight-line fallback never reaches a customer. Without a time, only the stops show |
| Track, Pick up now, store order | "12 min away" | Real. The same time, counted down while the driver is on the way to that door and this phone has signal |
| Share with a neighbor | What each gets, neighbors joined, earned | Setting and real. `referrals`, set by Thomas, and `customer_credits` |
| Home | Bags washed, store stops, miles | The same as Impact |
| Track | Step times, bag tags, bag count | Real. Bag scans |
| Receipt | Every line, card, refund | Real. `orders`, `payments`, Stripe |
| Orders | Amounts, counts | Real. "After count" until WashHQ counts |
| Shop | Miles to a store | Real. `live_stores`, in a straight line from the saved address |
| Shop | Price, stock, hours | Real. The store's own catalog |
| Shop, store, product, cart | "Order by 5:00 PM, get it today" | Real. `shop_today`: that store's hours, days off, the evening cutoff, and the tax rate for their ZIP, the same rules checkout uses. Hidden once it passes |
| Home | "Shop local" | Real. The same stores as Shop, open ones first |
| Shop | "At your door today" tiles | Real. `shop_finds`: on sale, in stock, at a store open right now |
| My store, This week | Orders, sales, minutes to answer, had it in stock | Real. `store_pulse`: that store's own orders, this week and the one before |
| My store, Nobody has these yet | How many people | Real. `store_demand`: different people who searched in 30 days and found nothing. Three or more |
| Store checkout | Items, tax, delivery, total | Setting and real. `quote_shop_order`, checked again before the card |
| Rate | Tip buttons, and the most you can tip | Choices, and a setting. `TIP_MAX_CENTS`, the server's own limit |
| Report a problem, Make it right | Hours left, refund, damage cover | Setting and real. `laundry_care`, and what's left on that order's charge. `care_options()` answers for that order |
| Track, Bags | Each bag's times | Real. That bag's own scans |
| Pay (drivers) | Every amount | Real. The earnings ledger and Stripe |
| A building's report | Homes, stops, visits, shared trips, miles, CO₂, code uses | Real. `building_report`: finished stops, `route_day_distances`, and `partner_uses`. Nothing under three homes. Miles **"coming soon"** until WashHQ's address is real |
| A building's desk | Units, bag counts, times | Real. Stops, WashHQ's count, and what the desk recorded |

## Numbers written into the words

`apps/consumer/__tests__/number-sources.test.ts` reads this table. A new number in customer text fails until it's here with a source.

| Words | Source |
|---|---|
| `From 9 PM to 7 AM, anything that can wait does` | Setting. `QUIET_START_HOUR` and `QUIET_END_HOUR` in `pushCopy.ts`, and `private.after_quiet` in 0130 |
| `If our price goes up, we tell you at least 7 days before` | Weekly pickups | The law, 17602(g). The server gives 8. 0128 |
| `8 AM to 8 PM, every day` | Setting. Support hours, Thomas, December 24, 2026. One constant, `SUPPORT_HOURS` |
| `Done in 7 days` | Range. `admin_drivers()` counts the last 7 days, admin only |
| `within 48 hours of delivery` | Policy. Free rewash or full refund, Thomas, December 24, 2026 |
| `Up to $100 an order` | Policy. Damage claims, Thomas, December 24, 2026. The database enforces it |
| `10-digit phone number` | A US phone number |
| `Enter all 10 digits` | A US phone number |
| `5-digit ZIP` | A US ZIP |
| `5 to 10 business days` | Published. Stripe, "Where is my customer's refund?" |
| `100% goes to your driver` | Setting. The ledger credits the whole tip. We pay Stripe's fee |
| `1 bag is headed to WashHQ` | Real. The count for that order |
| `Your 1 bag is at your front door` | Real. The count for that order |
| `1 bag` | Setting. The first step of the price ladder |
| `Order minimum is $0.50` | Setting. Stripe's smallest charge |
| `price from $0.01 to $10,000` | Setting. What a store may upload |
| `needs to cost at least $0.50` | Setting. The least a same-day item may cost. The database enforces it |
| `30% more for real streets` | Setting. `ROAD_FACTOR`, 1.3, the same as the route planner. Only on an estimate, and it says so |
| `You usually book` | Real. See Home above |
| `Usually {}` | Real. See Home above |
| `You usually send` | Real. See Home above |
| `You order most on` | Real. See Home above |
| `30 days` | A building's report. The range the button asks the server for |
| `90 days` | Same |
| `1 year` | Same |

## What this audit changed

| It said | Now |
|---|---|
| "You usually send 3" after one pickup | Needs 3 pickups |
| "Your most used store" after one order | Needs 2 |
| "From $7/bag" on the first screen, when bags go down to $5 | "$5 to $7", from the ladder |
| "Apply in about 5 minutes", "Most take a few days", Checkr and Stripe "take about 5 minutes" | Gone. Nobody measured them. The Checkr notification too |
| Refunds take "5 to 10 days" | "5 to 10 **business** days", in the app and the notification |
| Pick up now: 5 minutes, 5 minutes, and 2 minutes, typed into the app | Read from the settings that enforce them |
| The Impact card could show 0 miles as a result | Miles only from a measured route |

## Still an estimate

Nothing a customer sees about time. "Arriving in about 12 min" used to be straight-line miles at 18 mph. It's gone, in the app and in what the driver's phone sends.
