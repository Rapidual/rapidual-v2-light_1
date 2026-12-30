# How much driving Same-Day Stores saves

**These orders are made up. This is an estimate, not a measurement.** Nothing in it is in the app or shown to a customer. Real numbers come from Admin, Numbers, Same-Day Stores, once there are real orders and measured routes.

```bash
pnpm benchmark:same-day               # about 6 minutes, and the same answer every time
pnpm benchmark:same-day results.json  # and every number in a file
```

## The four ways

- **Apart**: the laundry route, and a second driver who does the store orders one after another, each from the branch nearest the door.
- **Nearest branch**: one driver. The store run goes in right before that customer's laundry stop.
- **Nearest, put in order**: one driver, the nearest branches, and Routing puts the whole day in order.
- **Rapidual**: one driver. Each order takes the branch that adds the least to the day so far, the way `same-day-checkout` does it. Then Routing puts the day in order.

Each made-up day has one laundry stop for every order, half pickups and half returns. 40% also want something from a store, and one in five of those from two. There's one driver for about every 20 orders, and the split is the same for all four.

## What it says

- One driver with Rapidual's routing drives **42% to 66% fewer miles** than two, and **23% to 57% fewer** than one driver going to the nearest branch before each door.
- A store stop adds **under 2 miles**, against 10 to 15 with a second driver.
- **Most of that is the order of the stops, not the branch.** Choosing the branch takes off another 5% to 17%.
- **It isn't always better.** On 43 of 200 days, taking each branch as the order came in ended up longer than the nearest branches put in order. Checking the nearest ones again once the day is full would fix that. That's a change to dispatch, so it isn't in this pull request.
- Store orders that come in through the morning save about as much as ones known before the driver leaves.

## What it can't say

- **Roads are a straight line times 1.3, at 18 mph.** There's no traffic, no bay to drive around, and no hills. `MAPBOX_SERVER_TOKEN` isn't used here.
- **WashHQ is the placeholder in Irvine.** Every number moves when the real address is set.
- 4 of the 35 branches are at a point from a source. The rest sit at the middle of their ZIP, so branches in one ZIP are at one spot, which makes combining them look easier than it is.
- Homes are scattered up to 0.8 miles around the middle of a ZIP.
- Every way knows the whole day's orders when it plans. A real day doesn't.
- Store hours, waiting in line, and parking aren't in it. Each stop is 4 minutes.
- Laguna Beach and Anaheim Hills aren't in today's 21 ZIPs. They're here because the brief asked.

## Reading the pay columns

- **Legal floor** is Prop 22's 2026 minimum: 120% of $16.90 an hour, plus $0.37 a mile. It follows the clock, so it hardly moves.
- **Trip pay** is what a driver would make if every order paid its own on-demand price ($2.50 + $0.35 a minute + $0.40 a mile, $8 at least), however it really rides. The same work pays the same, in fewer hours and miles. Paying that for combined orders is a decision, not a promise.

**Empty miles** are the ones with no bags and no store orders in the car. **CO₂** is 400 g a mile.

## The numbers

Made-up days, 8 for each row, averaged. 35 real branches, 4 at a surveyed point and the rest at the middle of their ZIP. Roads are a straight line × 1.3 at 18 mph, from the WashHQ placeholder.

### All six areas

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 128.1 | 96.7 | 79.9 | **74.1** | 42% | 23% | 13.2 | 6.1 | **1.0** |
| 20 | 216.2 | 172.4 | 98.5 | **82.2** | 62% | 52% | 14.6 | 9.8 | **0.3** |
| 30 | 303.5 | 232.5 | 136.5 | **123.6** | 59% | 47% | 14.8 | 9.7 | **1.8** |
| 40 | 357.5 | 283.7 | 139.5 | **124.0** | 65% | 56% | 13.3 | 9.5 | **1.2** |
| 50 | 450.1 | 353.8 | 183.4 | **153.4** | 66% | 57% | 13.8 | 9.7 | **1.3** |

### Today's service area only

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 86.0 | 61.3 | 46.7 | **43.8** | 49% | 29% | 11.1 | 5.6 | **1.7** |
| 20 | 142.1 | 103.4 | 59.6 | **55.4** | 61% | 46% | 10.3 | 6.0 | **1.0** |
| 30 | 211.0 | 148.1 | 87.6 | **82.3** | 61% | 44% | 10.4 | 5.8 | **1.1** |
| 40 | 259.6 | 188.7 | 95.8 | **86.4** | 67% | 54% | 9.6 | 5.9 | **0.6** |
| 50 | 318.9 | 243.7 | 121.4 | **115.1** | 64% | 53% | 9.7 | 6.5 | **1.0** |

### Today's area, when store orders come in through the morning

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 79.7 | 54.5 | 44.9 | **39.2** | 51% | 28% | 9.6 | 4.3 | **1.1** |
| 20 | 143.0 | 97.9 | 61.3 | **62.2** | 57% | 36% | 10.3 | 5.5 | **1.7** |
| 30 | 204.3 | 143.8 | 81.9 | **73.7** | 64% | 49% | 10.0 | 5.6 | **0.6** |
| 40 | 256.9 | 188.3 | 102.9 | **98.3** | 62% | 48% | 9.8 | 6.0 | **1.2** |
| 50 | 308.9 | 235.1 | 125.1 | **119.5** | 61% | 49% | 9.2 | 6.1 | **1.2** |

### All six areas, in full

| | | Empty miles | Empty miles cut | Stops a mile | Hours | Legal floor, hour | Legal floor, mile | Trip pay, hour | Trip pay, mile | CO₂ kg | CO₂ avoided kg |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 orders | Apart | 32.7 | 0.0 | 0.14 | 8.3 | $25.95 | $1.69 | $27.73 | $1.81 | 51.2 | 0.0 |
|  | Nearest | 0.0 | 32.7 | 0.19 | 6.6 | $25.69 | $1.76 | $35.15 | $2.41 | 38.7 | 12.6 |
|  | Nearest, put in order | 0.0 | 32.7 | 0.23 | 5.7 | $25.49 | $1.81 | $40.80 | $2.90 | 32.0 | 19.3 |
|  | **Rapidual** | 0.0 | 32.7 | 0.25 | 5.3 | $25.40 | $1.84 | $43.40 | $3.14 | 29.6 | 21.6 |
| 20 orders | Apart | 81.5 | 0.0 | 0.17 | 14.5 | $25.79 | $1.73 | $34.42 | $2.31 | 86.5 | 0.0 |
|  | Nearest | 0.0 | 81.5 | 0.22 | 12.1 | $25.56 | $1.79 | $41.41 | $2.90 | 69.0 | 17.5 |
|  | Nearest, put in order | 0.0 | 81.5 | 0.38 | 8.0 | $24.85 | $2.01 | $62.68 | $5.08 | 39.4 | 47.1 |
|  | **Rapidual** | 0.0 | 81.5 | 0.46 | 7.1 | $24.58 | $2.12 | $70.66 | $6.08 | 32.9 | 53.6 |
| 30 orders | Apart | 123.9 | 0.0 | 0.18 | 20.6 | $25.73 | $1.75 | $36.52 | $2.48 | 121.4 | 0.0 |
|  | Nearest | 3.0 | 120.8 | 0.24 | 16.6 | $25.44 | $1.82 | $45.38 | $3.26 | 93.0 | 28.4 |
|  | Nearest, put in order | 0.0 | 123.9 | 0.41 | 11.3 | $24.74 | $2.05 | $66.59 | $5.53 | 54.6 | 66.8 |
|  | **Rapidual** | 0.0 | 123.9 | 0.46 | 10.6 | $24.59 | $2.12 | $71.26 | $6.15 | 49.4 | 72.0 |
| 40 orders | Apart | 143.0 | 0.0 | 0.21 | 24.9 | $25.60 | $1.78 | $39.64 | $2.76 | 143.0 | 0.0 |
|  | Nearest | 1.0 | 142.0 | 0.27 | 20.8 | $25.33 | $1.86 | $47.53 | $3.49 | 113.5 | 29.6 |
|  | Nearest, put in order | 0.0 | 143.0 | 0.54 | 12.8 | $24.32 | $2.23 | $77.40 | $7.12 | 55.8 | 87.2 |
|  | **Rapidual** | 0.0 | 143.0 | 0.62 | 11.9 | $24.12 | $2.33 | $83.10 | $8.05 | 49.6 | 93.4 |
| 50 orders | Apart | 185.9 | 0.0 | 0.21 | 31.3 | $25.61 | $1.78 | $40.38 | $2.80 | 180.0 | 0.0 |
|  | Nearest | 6.1 | 179.7 | 0.27 | 25.9 | $25.33 | $1.86 | $48.80 | $3.58 | 141.5 | 38.5 |
|  | Nearest, put in order | 0.6 | 185.2 | 0.52 | 16.4 | $24.40 | $2.19 | $76.94 | $6.93 | 73.3 | 106.7 |
|  | **Rapidual** | 0.0 | 185.9 | 0.61 | 14.8 | $24.12 | $2.33 | $85.50 | $8.26 | 61.4 | 118.7 |

### One area at a time, 20 orders

| Area | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| Newport Beach | 108.4 | 91.3 | 35.6 | **33.9** | 69% | 63% | 8.8 | 7.0 | **0.8** |
| Corona del Mar | 121.8 | 107.3 | 27.4 | **30.4** | 75% | 72% | 10.8 | 9.3 | **1.1** |
| Irvine | 121.1 | 90.9 | 55.1 | **46.5** | 62% | 49% | 8.6 | 5.5 | **0.8** |
| Costa Mesa | 59.7 | 45.6 | 24.0 | **24.2** | 59% | 47% | 4.4 | 2.9 | **0.6** |
| Laguna Beach (not served yet) | 235.2 | 215.3 | 52.4 | **43.8** | 81% | 80% | 21.6 | 19.5 | **1.3** |
| Anaheim Hills (not served yet) | 234.7 | 211.2 | 49.2 | **50.8** | 78% | 76% | 20.6 | 18.1 | **0.9** |

### How many also want a store, 30 orders in today's area

| Share | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 20% | 146.7 | 110.8 | 82.6 | **75.0** | 49% | 32% | 12.2 | 6.7 | **1.2** |
| 40% | 211.0 | 148.1 | 87.6 | **82.3** | 61% | 44% | 10.4 | 5.8 | **1.1** |
| 60% | 274.3 | 194.9 | 92.0 | **82.1** | 70% | 58% | 10.1 | 6.2 | **0.7** |
| 80% | 329.4 | 232.2 | 97.1 | **88.2** | 73% | 62% | 9.4 | 5.9 | **0.8** |

200 days in all. Rapidual drove more than nearest on 0, more than nearest put in order on 43, and more than apart on 0. Days with a car over its shift or its space: apart 57, nearest 79, nearest put in order 10, Rapidual 8.
