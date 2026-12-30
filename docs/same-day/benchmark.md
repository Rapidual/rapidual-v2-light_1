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

- One driver with Rapidual's routing drives **40% to 66% fewer miles** than two, and **19% to 55% fewer** than one driver going to the nearest branch before each door.
- A store stop adds **under 2 miles**, against 10 to 15 with a second driver.
- **Most of that is the order of the stops, not the branch.** Choosing the branch takes off another 6% to 12% across all six areas.
- **It isn't always better.** On 43 of 200 days, taking each branch as the order came in ended up longer than the nearest branches put in order. Checking the nearest ones again once the day is full would fix that. That's a change to dispatch, so it isn't in this pull request.
- Store orders that come in through the morning save about as much as ones known before the driver leaves.

## What it can't say

- **Roads are a straight line times 1.3, at 18 mph.** There's no traffic, no bay to drive around, and no hills. `MAPBOX_SERVER_TOKEN` isn't used here.
- **WashHQ is the placeholder in Irvine.** Every number moves when the real address is set.
- Branches are where `branches.csv` puts them. 25 of the 35 have two maps agreeing. The other 10 have one source, and could be a door or two off. These numbers replace the first ones, which had 31 branches at the middle of their ZIP.
- Homes are scattered up to 0.8 miles around the middle of a ZIP.
- Every way knows the whole day's orders when it plans. A real day doesn't.
- Store hours, waiting in line, and parking aren't in it. Each stop is 4 minutes.
- Laguna Beach and Anaheim Hills aren't in today's 21 ZIPs. They're here because the brief asked.

## Reading the pay columns

- **Legal floor** is Prop 22's 2026 minimum: 120% of $16.90 an hour, plus $0.37 a mile. It follows the clock, so it hardly moves.
- **Trip pay** is what a driver would make if every order paid its own on-demand price ($2.50 + $0.35 a minute + $0.40 a mile, $8 at least), however it really rides. The same work pays the same, in fewer hours and miles. Paying that for combined orders is a decision, not a promise.

**Empty miles** are the ones with no bags and no store orders in the car. **CO₂** is 400 g a mile.

## The numbers

Made-up days, 8 for each row, averaged. 35 real branches, each at its own spot. Roads are a straight line × 1.3 at 18 mph, from the WashHQ placeholder.

### All six areas

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 127.8 | 94.5 | 82.3 | **76.8** | 40% | 19% | 13.1 | 5.6 | **1.7** |
| 20 | 212.8 | 169.5 | 103.1 | **90.4** | 58% | 47% | 14.2 | 9.5 | **1.1** |
| 30 | 302.7 | 230.4 | 135.6 | **123.5** | 59% | 46% | 14.7 | 9.5 | **1.8** |
| 40 | 363.2 | 285.0 | 137.2 | **129.6** | 64% | 55% | 13.6 | 9.6 | **1.5** |
| 50 | 454.8 | 357.0 | 183.2 | **163.8** | 64% | 54% | 14.0 | 9.8 | **1.7** |

### Today's service area only

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 90.1 | 62.1 | 50.3 | **44.5** | 51% | 28% | 12.1 | 5.8 | **1.9** |
| 20 | 142.3 | 101.0 | 62.6 | **54.7** | 62% | 46% | 10.3 | 5.8 | **0.9** |
| 30 | 216.5 | 155.4 | 93.8 | **84.4** | 61% | 46% | 10.8 | 6.4 | **1.2** |
| 40 | 268.0 | 192.6 | 102.1 | **91.1** | 66% | 53% | 10.1 | 6.1 | **0.9** |
| 50 | 325.7 | 252.0 | 129.8 | **122.8** | 62% | 51% | 9.9 | 6.8 | **1.4** |

### Today's area, when store orders come in through the morning

| Orders | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 83.5 | 56.5 | 44.1 | **42.8** | 49% | 24% | 10.3 | 4.7 | **1.9** |
| 20 | 143.0 | 97.2 | 67.4 | **68.2** | 52% | 30% | 10.3 | 5.4 | **2.3** |
| 30 | 208.2 | 147.4 | 90.1 | **84.4** | 59% | 43% | 10.2 | 5.9 | **1.4** |
| 40 | 260.9 | 191.5 | 111.1 | **102.5** | 61% | 46% | 10.0 | 6.2 | **1.4** |
| 50 | 320.3 | 241.0 | 132.8 | **130.5** | 59% | 46% | 9.7 | 6.3 | **1.6** |

### All six areas, in full

| | | Empty miles | Empty miles cut | Stops a mile | Hours | Legal floor, hour | Legal floor, mile | Trip pay, hour | Trip pay, mile | CO₂ kg | CO₂ avoided kg |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 orders | Apart | 35.2 | 0.0 | 0.15 | 8.3 | $25.95 | $1.69 | $27.23 | $1.78 | 51.1 | 0.0 |
|  | Nearest | 0.0 | 35.2 | 0.20 | 6.5 | $25.67 | $1.76 | $35.11 | $2.41 | 37.8 | 13.3 |
|  | Nearest, put in order | 0.0 | 35.2 | 0.23 | 5.8 | $25.53 | $1.80 | $39.10 | $2.76 | 32.9 | 18.2 |
|  | **Rapidual** | 0.0 | 35.2 | 0.24 | 5.5 | $25.44 | $1.82 | $41.40 | $2.97 | 30.7 | 20.4 |
| 20 orders | Apart | 79.3 | 0.0 | 0.18 | 14.3 | $25.78 | $1.74 | $34.67 | $2.33 | 85.1 | 0.0 |
|  | Nearest | 0.0 | 79.3 | 0.22 | 11.9 | $25.54 | $1.80 | $41.76 | $2.94 | 67.8 | 17.3 |
|  | Nearest, put in order | 0.0 | 79.3 | 0.36 | 8.2 | $24.92 | $1.99 | $60.32 | $4.82 | 41.2 | 43.9 |
|  | **Rapidual** | 0.0 | 79.3 | 0.42 | 7.5 | $24.72 | $2.06 | $66.26 | $5.54 | 36.2 | 48.9 |
| 30 orders | Apart | 121.9 | 0.0 | 0.18 | 20.5 | $25.73 | $1.75 | $36.68 | $2.49 | 121.1 | 0.0 |
|  | Nearest | 2.8 | 119.1 | 0.24 | 16.5 | $25.43 | $1.83 | $45.73 | $3.29 | 92.1 | 29.0 |
|  | Nearest, put in order | 0.0 | 121.9 | 0.42 | 11.3 | $24.73 | $2.06 | $67.15 | $5.61 | 54.2 | 66.9 |
|  | **Rapidual** | 1.4 | 120.5 | 0.46 | 10.6 | $24.59 | $2.11 | $71.33 | $6.15 | 49.4 | 71.7 |
| 40 orders | Apart | 146.8 | 0.0 | 0.21 | 25.2 | $25.61 | $1.78 | $39.21 | $2.72 | 145.3 | 0.0 |
|  | Nearest | 1.0 | 145.7 | 0.27 | 20.9 | $25.33 | $1.86 | $47.45 | $3.48 | 114.0 | 31.3 |
|  | Nearest, put in order | 0.0 | 146.8 | 0.55 | 12.6 | $24.29 | $2.24 | $78.21 | $7.22 | 54.9 | 90.4 |
|  | **Rapidual** | 0.0 | 146.8 | 0.58 | 12.2 | $24.20 | $2.29 | $80.93 | $7.66 | 51.8 | 93.4 |
| 50 orders | Apart | 188.8 | 0.0 | 0.21 | 31.5 | $25.62 | $1.78 | $40.07 | $2.78 | 181.9 | 0.0 |
|  | Nearest | 6.5 | 182.3 | 0.26 | 26.1 | $25.34 | $1.85 | $48.55 | $3.56 | 142.8 | 39.1 |
|  | Nearest, put in order | 0.0 | 188.8 | 0.52 | 16.4 | $24.40 | $2.19 | $77.07 | $6.94 | 73.3 | 108.7 |
|  | **Rapidual** | 0.0 | 188.8 | 0.58 | 15.4 | $24.22 | $2.28 | $82.61 | $7.81 | 65.5 | 116.4 |

### One area at a time, 20 orders

| Area | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| Newport Beach | 108.2 | 89.6 | 41.9 | **42.1** | 61% | 53% | 8.7 | 6.7 | **1.7** |
| Corona del Mar | 116.5 | 101.6 | 30.2 | **30.1** | 74% | 70% | 10.2 | 8.6 | **1.0** |
| Irvine | 123.9 | 94.0 | 55.1 | **47.9** | 61% | 49% | 8.9 | 5.8 | **1.0** |
| Costa Mesa | 73.4 | 58.4 | 28.2 | **28.8** | 61% | 51% | 5.8 | 4.2 | **1.1** |
| Laguna Beach (not served yet) | 213.9 | 195.1 | 50.5 | **42.7** | 80% | 78% | 19.3 | 17.3 | **1.1** |
| Anaheim Hills (not served yet) | 254.7 | 232.3 | 51.3 | **53.4** | 79% | 77% | 22.7 | 20.3 | **1.1** |

### How many also want a store, 30 orders in today's area

| Share | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |
|---|---|---|---|---|---|---|---|---|---|
| 20% | 150.7 | 115.1 | 82.3 | **76.4** | 49% | 34% | 12.9 | 7.3 | **1.4** |
| 40% | 216.5 | 155.4 | 93.8 | **84.4** | 61% | 46% | 10.8 | 6.4 | **1.2** |
| 60% | 284.3 | 203.7 | 101.0 | **84.0** | 70% | 59% | 10.6 | 6.6 | **0.8** |
| 80% | 339.5 | 244.0 | 107.4 | **92.7** | 73% | 62% | 9.8 | 6.3 | **0.9** |

200 days in all. Rapidual drove more than nearest on 0, more than nearest put in order on 43, and more than apart on 0. Days with a car over its shift or its space: apart 56, nearest 78, nearest put in order 14, Rapidual 10.
