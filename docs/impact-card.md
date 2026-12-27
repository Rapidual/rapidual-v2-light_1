# The impact card

Migration 0129. Off until `impact_card` says on. On, it takes the place of the one-line impact row on Home, right under the order card. The savings card stays.

## What a customer sees

| When | The card says |
| --- | --- |
| No shared trip yet | "One trip, not two", how it works, and no numbers |
| Shared trips, but WashHQ's address is a stand-in | How many trips. Miles and CO₂ "once we can measure them" |
| Not measured yet | How many trips, and to check tomorrow |
| Measured | Miles not driven, shared trips, pounds of CO₂ |
| Sharing was longer | It says so |

Tapping it opens each trip, Orange County's totals, and how it's worked out.

## Where the numbers come from

- **A shared trip** is a day one driver finished both laundry and store stops, with one of theirs on it.
- **Miles** are measured on real roads the night after, by `compute-route-distances`: the laundry stops alone, plus the store stops alone, less the route that did both.
- **Their part** is their stops out of all the stops that day.
- **CO₂** is 400 grams a mile, from the EPA.
- **A day that couldn't be measured** counts as a trip, and never as miles. It isn't filled in.
- **Orange County's total** shows at five households, so it can't be read back to one customer.

Fixed here: a store order placed through us didn't count as the customer's own stops, so their share came out low.

## Checking it

Admin, Account, **Impact numbers**. Every route, the math, which orders were on it, and a file. The top says if the rows add up to what customers see.

## Before you turn it on

1. **Set WashHQ's real address.** Until then the card has trips and no miles. How is in `0042_route_distances.sql`.
2. Give `compute-route-distances` its secrets, in `docs/go-live-runbook.md`.

```sql
update app_settings set value = value || '{"enabled": true}' where key = 'impact_card';
```

## Undo

Turn the switch off, or run `supabase/rollbacks/0129_impact_card.sql`. It only reads, so nothing is lost.
