# Orange County route density and unit economics

Founder and investor planning note for Rapidual's dual last-mile model: one gig driver runs same-day retail pickups (Target, CVS, Sephora, Best Buy, Home Depot, Dick's) and laundry pickup / drop-off washed at WashHQ on the same Orange County route.

Every figure below is produced by the offline simulator. Re-run the same command to reproduce it. These are made-up days on real branch coordinates, not measured Mapbox routes, and they are not customer-facing Impact numbers.

```bash
node scripts/sim/oc-route-sim.mjs --seed 20261227 --trials 8 --year 2026 --washhq-cost 2.10 --markdown
node scripts/sim/oc-route-sim.mjs --seed 20261227 --json
node --test scripts/sim/oc-route-sim.test.mjs
```

## Executive summary

At a 40% retail attach rate, combined multi-stop routes move from **5.49 miles/order** and **-$4.26 contribution/order** at 10 laundry households/day to **1.80 miles/order** and **$1.91 contribution/order** at 250 households/day.

Batching cuts **48.7%** of unbatched miles at 10 households/day and **87.6%** at 250 households/day (laundry dedicated hub-and-spoke plus unbatched store-to-door trips as the baseline). CO₂ saved uses the EPA passenger-vehicle factor of 400 g per vehicle mile.

The density lever is stops per hour: combined routes run **3.30 stops/hour** at 10 households/day and **6.91 stops/hour** at 250. Driver pay is modeled at the Prop 22 floor or the published on-demand scenario, whichever is higher, because scheduled route rates are still unset.

At the default fees, combined contribution per order first turns positive at **100** households/day. Unbatched retail stays deeply negative because a $5.99 delivery fee cannot cover a dedicated hub trip under Prop 22.

Key levers:

- **Orders per day.** Miles per order fall as more doors share a window and a driver.
- **Retail attach rate.** Each attached store order adds a pickup and a drop-off that can ride the laundry route.
- **Delivery fee.** Rapidual keeps the Same-Day Stores delivery fee ($5.99 alone, $3.99 when bundled with laundry unless `--retail-fee` is set). Retail goods are pass-through.
- **WashHQ cost and street address.** Wash cost defaults to a labeled planning fixture. Depot miles stay on the Irvine placeholder until Thomas confirms the street address.

## How to read the three models

1. **Laundry-only routes.** WashHQ hub-and-spoke pickups and returns, batched inside the 8 AM, 11 AM, and 2 PM windows.
2. **Unbatched Same-Day Retail.** Each store order is its own point-to-point trip: WashHQ → branch → door → WashHQ. DoorDash / Instacart style, no batching.
3. **Rapidual combined multi-stop routes.** One driver batches laundry pickups / drop-offs and Same-Day Stores pickups / deliveries in the same OC windows.

`orders/day` is laundry households. Attach rate is the share of those households that also place a Same-Day Stores order.

## Route efficiency and sustainability

| Orders/day | Attach | Model | Miles | Miles/order | Stops/hour | Miles saved vs unbatched | CO₂ g | CO₂ lb | CO₂ saved g | CO₂ saved lb |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 20.0% | Laundry-only | 60.9 | 6.09 | 2.47 | 37.6% | 24349 | 53.68 | 14701 | 32.41 |
| 10 | 20.0% | Unbatched retail | 28.0 | 14.01 | 2.20 | baseline | 11209 | 24.71 | 0 | 0.00 |
| 10 | 20.0% | Combined | 69.7 | 5.81 | 2.92 | 44.6% | 27870 | 61.44 | 22390 | 49.36 |
| 10 | 40.0% | Laundry-only | 60.9 | 6.09 | 2.47 | 37.6% | 24349 | 53.68 | 14701 | 32.41 |
| 10 | 40.0% | Unbatched retail | 52.2 | 13.06 | 2.33 | baseline | 20891 | 46.06 | 0 | 0.00 |
| 10 | 40.0% | Combined | 76.9 | 5.49 | 3.30 | 48.7% | 30764 | 67.82 | 29178 | 64.33 |
| 10 | 60.0% | Laundry-only | 60.9 | 6.09 | 2.47 | 37.6% | 24349 | 53.68 | 14701 | 32.41 |
| 10 | 60.0% | Unbatched retail | 83.5 | 13.92 | 2.21 | baseline | 33411 | 73.66 | 0 | 0.00 |
| 10 | 60.0% | Combined | 83.5 | 5.22 | 3.62 | 53.9% | 33387 | 73.61 | 39075 | 86.15 |
| 25 | 20.0% | Laundry-only | 163.2 | 6.53 | 2.33 | 53.3% | 65267 | 143.89 | 74504 | 164.25 |
| 25 | 20.0% | Unbatched retail | 88.5 | 17.70 | 1.80 | baseline | 35390 | 78.02 | 0 | 0.00 |
| 25 | 20.0% | Combined | 178.8 | 5.96 | 2.86 | 59.2% | 71503 | 157.64 | 103659 | 228.53 |
| 25 | 40.0% | Laundry-only | 163.2 | 6.53 | 2.33 | 53.3% | 65267 | 143.89 | 74504 | 164.25 |
| 25 | 40.0% | Unbatched retail | 165.1 | 16.51 | 1.91 | baseline | 66033 | 145.58 | 0 | 0.00 |
| 25 | 40.0% | Combined | 192.0 | 5.48 | 3.30 | 62.7% | 76782 | 169.27 | 129023 | 284.45 |
| 25 | 60.0% | Laundry-only | 163.2 | 6.53 | 2.33 | 53.3% | 65267 | 143.89 | 74504 | 164.25 |
| 25 | 60.0% | Unbatched retail | 244.2 | 16.28 | 1.93 | baseline | 97697 | 215.38 | 0 | 0.00 |
| 25 | 60.0% | Combined | 197.0 | 4.93 | 3.77 | 66.8% | 78816 | 173.76 | 158653 | 349.77 |
| 50 | 20.0% | Laundry-only | 204.8 | 4.10 | 3.40 | 69.6% | 81922 | 180.61 | 187618 | 413.63 |
| 50 | 20.0% | Unbatched retail | 155.2 | 15.52 | 2.01 | baseline | 62075 | 136.85 | 0 | 0.00 |
| 50 | 20.0% | Combined | 231.4 | 3.86 | 4.00 | 72.1% | 92560 | 204.06 | 239055 | 527.03 |
| 50 | 40.0% | Laundry-only | 204.8 | 4.10 | 3.40 | 69.6% | 81922 | 180.61 | 187618 | 413.63 |
| 50 | 40.0% | Unbatched retail | 318.4 | 15.92 | 1.97 | baseline | 127362 | 280.79 | 0 | 0.00 |
| 50 | 40.0% | Combined | 258.8 | 3.70 | 4.42 | 73.9% | 103520 | 228.22 | 293381 | 646.79 |
| 50 | 60.0% | Laundry-only | 204.8 | 4.10 | 3.40 | 69.6% | 81922 | 180.61 | 187618 | 413.63 |
| 50 | 60.0% | Unbatched retail | 470.4 | 15.68 | 1.99 | baseline | 188166 | 414.84 | 0 | 0.00 |
| 50 | 60.0% | Combined | 279.0 | 3.49 | 4.82 | 75.6% | 111606 | 246.05 | 346099 | 763.02 |
| 100 | 20.0% | Laundry-only | 273.4 | 2.73 | 4.58 | 79.6% | 109346 | 241.07 | 425801 | 938.73 |
| 100 | 20.0% | Unbatched retail | 317.9 | 15.90 | 1.97 | baseline | 127162 | 280.34 | 0 | 0.00 |
| 100 | 20.0% | Combined | 328.9 | 2.74 | 5.07 | 80.1% | 131579 | 290.08 | 530730 | 1170.06 |
| 100 | 40.0% | Laundry-only | 273.4 | 2.73 | 4.58 | 79.6% | 109346 | 241.07 | 425801 | 938.73 |
| 100 | 40.0% | Unbatched retail | 628.1 | 15.70 | 1.99 | baseline | 251232 | 553.87 | 0 | 0.00 |
| 100 | 40.0% | Combined | 379.3 | 2.71 | 5.45 | 80.7% | 151739 | 334.53 | 634640 | 1399.14 |
| 100 | 60.0% | Laundry-only | 273.4 | 2.73 | 4.58 | 79.6% | 109346 | 241.07 | 425801 | 938.73 |
| 100 | 60.0% | Unbatched retail | 946.6 | 15.78 | 1.98 | baseline | 378621 | 834.72 | 0 | 0.00 |
| 100 | 60.0% | Combined | 387.9 | 2.42 | 6.08 | 83.0% | 155151 | 342.05 | 758617 | 1672.46 |
| 250 | 20.0% | Laundry-only | 468.7 | 1.87 | 5.86 | 86.5% | 187486 | 413.34 | 1198086 | 2641.33 |
| 250 | 20.0% | Unbatched retail | 811.5 | 16.23 | 1.93 | baseline | 324598 | 715.62 | 0 | 0.00 |
| 250 | 20.0% | Combined | 564.8 | 1.88 | 6.40 | 86.8% | 225900 | 498.03 | 1484269 | 3272.25 |
| 250 | 40.0% | Laundry-only | 468.7 | 1.87 | 5.86 | 86.5% | 187486 | 413.34 | 1198086 | 2641.33 |
| 250 | 40.0% | Unbatched retail | 1619.7 | 16.20 | 1.94 | baseline | 647869 | 1428.31 | 0 | 0.00 |
| 250 | 40.0% | Combined | 631.7 | 1.80 | 6.91 | 87.6% | 252668 | 557.04 | 1780773 | 3925.93 |
| 250 | 60.0% | Laundry-only | 468.7 | 1.87 | 5.86 | 86.5% | 187486 | 413.34 | 1198086 | 2641.33 |
| 250 | 60.0% | Unbatched retail | 2418.1 | 16.12 | 1.94 | baseline | 967226 | 2132.37 | 0 | 0.00 |
| 250 | 60.0% | Combined | 689.6 | 1.72 | 7.34 | 88.3% | 275853 | 608.15 | 2076944 | 4578.88 |

## Driver economics and Prop 22

Prop 22 floor = ceil(120% of California minimum wage × engaged hours + the year's mileage stipend). 2026: $16.90 minimum wage and $0.37 per engaged mile, read from `packages/routing/src/constants.ts`. Tips are excluded from the floor and paid entirely to the driver. Scheduled route rates are unset, so driver payout is the higher of the published on-demand scenario and this floor.

| Orders/day | Attach | Model | Engaged hours | Engaged miles | Driver $/hr | Prop 22 floor | Floor met | $/hr with tips |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | ---: |
| 10 | 20.0% | Laundry-only | 4.05 | 60.9 | $28.87 | $104.63 | yes | $28.87 |
| 10 | 20.0% | Unbatched retail | 1.82 | 28.0 | $29.90 | $47.36 | yes | $29.90 |
| 10 | 20.0% | Combined | 4.80 | 69.7 | $28.37 | $123.21 | yes | $28.37 |
| 10 | 40.0% | Laundry-only | 4.05 | 60.9 | $28.87 | $104.63 | yes | $28.87 |
| 10 | 40.0% | Unbatched retail | 3.43 | 52.2 | $30.00 | $88.99 | yes | $30.00 |
| 10 | 40.0% | Combined | 5.47 | 76.9 | $27.99 | $139.45 | yes | $27.99 |
| 10 | 60.0% | Laundry-only | 4.05 | 60.9 | $28.87 | $104.63 | yes | $28.87 |
| 10 | 60.0% | Unbatched retail | 5.44 | 83.5 | $29.91 | $141.25 | yes | $29.91 |
| 10 | 60.0% | Combined | 6.10 | 83.5 | $27.70 | $154.67 | yes | $27.70 |
| 25 | 20.0% | Laundry-only | 10.73 | 163.2 | $27.78 | $278.01 | yes | $27.78 |
| 25 | 20.0% | Unbatched retail | 5.58 | 88.5 | $29.59 | $145.94 | yes | $29.59 |
| 25 | 20.0% | Combined | 12.26 | 178.8 | $27.44 | $314.87 | yes | $27.44 |
| 25 | 40.0% | Laundry-only | 10.73 | 163.2 | $27.78 | $278.01 | yes | $27.78 |
| 25 | 40.0% | Unbatched retail | 10.50 | 165.1 | $29.67 | $274.12 | yes | $29.67 |
| 25 | 40.0% | Combined | 13.66 | 192.0 | $27.17 | $348.14 | yes | $27.17 |
| 25 | 60.0% | Laundry-only | 10.73 | 163.2 | $27.78 | $278.01 | yes | $27.78 |
| 25 | 60.0% | Unbatched retail | 15.57 | 244.2 | $29.69 | $406.11 | yes | $29.69 |
| 25 | 60.0% | Combined | 14.61 | 197.0 | $26.91 | $369.27 | yes | $26.91 |
| 50 | 20.0% | Laundry-only | 14.71 | 204.8 | $27.08 | $374.13 | yes | $27.08 |
| 50 | 20.0% | Unbatched retail | 9.95 | 155.2 | $29.75 | $259.31 | yes | $29.75 |
| 50 | 20.0% | Combined | 17.52 | 231.4 | $26.71 | $440.97 | yes | $26.71 |
| 50 | 40.0% | Laundry-only | 14.71 | 204.8 | $27.08 | $374.13 | yes | $27.08 |
| 50 | 40.0% | Unbatched retail | 20.36 | 318.4 | $29.72 | $530.63 | yes | $29.72 |
| 50 | 40.0% | Combined | 20.38 | 258.8 | $26.45 | $509.02 | yes | $26.45 |
| 50 | 60.0% | Laundry-only | 14.71 | 204.8 | $27.08 | $374.13 | yes | $27.08 |
| 50 | 60.0% | Unbatched retail | 30.13 | 470.4 | $29.74 | $785.18 | yes | $29.74 |
| 50 | 60.0% | Combined | 22.83 | 279.0 | $26.22 | $566.32 | yes | $26.22 |
| 100 | 20.0% | Laundry-only | 21.85 | 273.4 | $26.69 | $544.34 | yes | $26.69 |
| 100 | 20.0% | Unbatched retail | 20.33 | 317.9 | $29.72 | $529.88 | yes | $29.72 |
| 100 | 20.0% | Combined | 27.61 | 328.9 | $26.31 | $681.61 | yes | $26.31 |
| 100 | 40.0% | Laundry-only | 21.85 | 273.4 | $26.69 | $544.34 | yes | $26.69 |
| 100 | 40.0% | Unbatched retail | 40.23 | 628.1 | $29.74 | $1048.19 | yes | $29.74 |
| 100 | 40.0% | Combined | 33.07 | 379.3 | $26.04 | $811.12 | yes | $26.04 |
| 100 | 60.0% | Laundry-only | 21.85 | 273.4 | $26.69 | $544.34 | yes | $26.69 |
| 100 | 60.0% | Unbatched retail | 60.59 | 946.6 | $29.73 | $1578.92 | yes | $29.73 |
| 100 | 60.0% | Combined | 36.22 | 387.9 | $25.70 | $877.97 | yes | $25.70 |
| 250 | 20.0% | Laundry-only | 42.71 | 468.7 | $26.27 | $1039.52 | yes | $26.27 |
| 250 | 20.0% | Unbatched retail | 51.75 | 811.5 | $29.69 | $1349.74 | yes | $29.69 |
| 250 | 20.0% | Combined | 54.71 | 564.8 | $25.82 | $1318.45 | yes | $25.82 |
| 250 | 40.0% | Laundry-only | 42.71 | 468.7 | $26.27 | $1039.52 | yes | $26.27 |
| 250 | 40.0% | Unbatched retail | 103.32 | 1619.7 | $29.70 | $2694.52 | yes | $29.70 |
| 250 | 40.0% | Combined | 65.09 | 631.7 | $25.46 | $1553.80 | yes | $25.46 |
| 250 | 60.0% | Laundry-only | 42.71 | 468.7 | $26.27 | $1039.52 | yes | $26.27 |
| 250 | 60.0% | Unbatched retail | 154.34 | 2418.1 | $29.70 | $4024.64 | yes | $29.70 |
| 250 | 60.0% | Combined | 74.98 | 689.6 | $25.18 | $1775.76 | yes | $25.18 |

## Contribution margin

Contribution = Rapidual revenue − Stripe (2.9% + 30¢ on Rapidual's fee) − WashHQ wash cost − driver payout. Same-Day Stores revenue is the delivery fee only.

| Orders/day | Attach | Model | Revenue | Stripe | WashHQ | Driver payout | Contribution | CM / order |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 20.0% | Laundry-only | $129.13 | $6.74 | $43.05 | $116.88 | -$37.54 | -$3.75 |
| 10 | 20.0% | Unbatched retail | $11.98 | $0.94 | $0.00 | $54.52 | -$43.47 | -$21.74 |
| 10 | 20.0% | Combined | $137.11 | $7.58 | $43.05 | $136.27 | -$49.79 | -$4.15 |
| 10 | 40.0% | Laundry-only | $129.13 | $6.74 | $43.05 | $116.88 | -$37.54 | -$3.75 |
| 10 | 40.0% | Unbatched retail | $23.96 | $1.88 | $0.00 | $103.05 | -$80.96 | -$20.24 |
| 10 | 40.0% | Combined | $145.09 | $8.42 | $43.05 | $153.21 | -$59.59 | -$4.26 |
| 10 | 60.0% | Laundry-only | $129.13 | $6.74 | $43.05 | $116.88 | -$37.54 | -$3.75 |
| 10 | 60.0% | Unbatched retail | $35.94 | $2.82 | $0.00 | $162.69 | -$129.57 | -$21.60 |
| 10 | 60.0% | Combined | $153.07 | $9.26 | $43.05 | $169.08 | -$68.32 | -$4.27 |
| 25 | 20.0% | Laundry-only | $304.38 | $16.31 | $100.28 | $298.15 | -$110.36 | -$4.41 |
| 25 | 20.0% | Unbatched retail | $29.95 | $2.35 | $0.00 | $165.14 | -$137.54 | -$27.51 |
| 25 | 20.0% | Combined | $324.33 | $18.41 | $100.28 | $336.57 | -$130.93 | -$4.36 |
| 25 | 40.0% | Laundry-only | $304.38 | $16.31 | $100.28 | $298.15 | -$110.36 | -$4.41 |
| 25 | 40.0% | Unbatched retail | $59.90 | $4.70 | $0.00 | $311.68 | -$256.48 | -$25.65 |
| 25 | 40.0% | Combined | $344.28 | $20.51 | $100.28 | $371.24 | -$147.75 | -$4.22 |
| 25 | 60.0% | Laundry-only | $304.38 | $16.31 | $100.28 | $298.15 | -$110.36 | -$4.41 |
| 25 | 60.0% | Unbatched retail | $89.85 | $7.05 | $0.00 | $462.22 | -$379.42 | -$25.29 |
| 25 | 60.0% | Combined | $364.23 | $22.61 | $100.28 | $393.21 | -$151.87 | -$3.80 |
| 50 | 20.0% | Laundry-only | $622.50 | $33.03 | $205.54 | $398.38 | -$14.44 | -$0.29 |
| 50 | 20.0% | Unbatched retail | $59.90 | $4.70 | $0.00 | $296.17 | -$240.97 | -$24.10 |
| 50 | 20.0% | Combined | $662.40 | $37.23 | $205.54 | $468.04 | -$48.41 | -$0.81 |
| 50 | 40.0% | Laundry-only | $622.50 | $33.03 | $205.54 | $398.38 | -$14.44 | -$0.29 |
| 50 | 40.0% | Unbatched retail | $119.80 | $9.40 | $0.00 | $604.93 | -$494.53 | -$24.73 |
| 50 | 40.0% | Combined | $702.30 | $41.43 | $205.54 | $538.97 | -$83.64 | -$1.19 |
| 50 | 60.0% | Laundry-only | $622.50 | $33.03 | $205.54 | $398.38 | -$14.44 | -$0.29 |
| 50 | 60.0% | Unbatched retail | $179.70 | $14.10 | $0.00 | $896.12 | -$730.52 | -$24.35 |
| 50 | 60.0% | Combined | $742.20 | $45.63 | $205.54 | $598.64 | -$107.60 | -$1.35 |
| 100 | 20.0% | Laundry-only | $1270.50 | $66.78 | $421.58 | $583.30 | $198.85 | $1.99 |
| 100 | 20.0% | Unbatched retail | $119.80 | $9.40 | $0.00 | $604.15 | -$493.75 | -$24.69 |
| 100 | 20.0% | Combined | $1350.30 | $75.18 | $421.58 | $726.38 | $127.17 | $1.06 |
| 100 | 40.0% | Laundry-only | $1270.50 | $66.78 | $421.58 | $583.30 | $198.85 | $1.99 |
| 100 | 40.0% | Unbatched retail | $239.60 | $18.80 | $0.00 | $1196.20 | -$975.40 | -$24.38 |
| 100 | 40.0% | Combined | $1430.10 | $83.58 | $421.58 | $861.34 | $63.61 | $0.45 |
| 100 | 60.0% | Laundry-only | $1270.50 | $66.78 | $421.58 | $583.30 | $198.85 | $1.99 |
| 100 | 60.0% | Unbatched retail | $359.40 | $28.20 | $0.00 | $1801.22 | -$1470.02 | -$24.50 |
| 100 | 60.0% | Combined | $1509.90 | $91.98 | $421.58 | $930.70 | $65.65 | $0.41 |
| 250 | 20.0% | Laundry-only | $3195.88 | $167.54 | $1060.50 | $1121.89 | $845.95 | $3.38 |
| 250 | 20.0% | Unbatched retail | $299.50 | $23.50 | $0.00 | $1536.59 | -$1260.59 | -$25.21 |
| 250 | 20.0% | Combined | $3395.38 | $188.54 | $1060.50 | $1412.35 | $733.99 | $2.45 |
| 250 | 40.0% | Laundry-only | $3195.88 | $167.54 | $1060.50 | $1121.89 | $845.95 | $3.38 |
| 250 | 40.0% | Unbatched retail | $599.00 | $47.00 | $0.00 | $3067.99 | -$2515.99 | -$25.16 |
| 250 | 40.0% | Combined | $3594.88 | $209.54 | $1060.50 | $1657.19 | $667.65 | $1.91 |
| 250 | 60.0% | Laundry-only | $3195.88 | $167.54 | $1060.50 | $1121.89 | $845.95 | $3.38 |
| 250 | 60.0% | Unbatched retail | $898.50 | $70.50 | $0.00 | $4584.08 | -$3756.07 | -$25.04 |
| 250 | 60.0% | Combined | $3794.38 | $230.54 | $1060.50 | $1888.00 | $615.34 | $1.54 |

## Break-even density

Fixed ops default to $0.00/day because the hosted fixed-ops figure is unset. Re-run with `--fixed-ops-per-day` once Thomas sets it. Positive contribution is the first volume tier whose combined CM/order is above zero.

| Attach | First volume with CM/order > 0 | Orders/day to cover fixed ops | Daily CM at 250 orders |
| ---: | ---: | ---: | ---: |
| 20.0% | 100 | fixed ops unset | $733.99 |
| 40.0% | 100 | fixed ops unset | $667.65 |
| 60.0% | 100 | fixed ops unset | $615.34 |

## Delivery pricing and attach-rate sensitivity

Combined-route contribution per order at a 40% attach rate, sweeping a flat laundry fee per order (this overrides the bag ladder) and the retail delivery fee. Default sweep revenue still uses the bag ladder. Reproduce with the same seed; this matrix is included in `--json`.

| Orders/day | Laundry fee | Retail fee | Combined CM / order | Daily contribution |
| ---: | ---: | ---: | ---: | ---: |
| 50 | $11.00 | $3.99 | -$2.20 | -$154.11 |
| 50 | $11.00 | $5.99 | -$1.64 | -$115.11 |
| 50 | $11.00 | $7.99 | -$1.09 | -$76.31 |
| 50 | $13.00 | $3.99 | -$0.82 | -$57.11 |
| 50 | $13.00 | $5.99 | -$0.26 | -$18.11 |
| 50 | $13.00 | $7.99 | $0.30 | $20.69 |
| 50 | $15.00 | $3.99 | $0.57 | $39.89 |
| 50 | $15.00 | $5.99 | $1.13 | $78.89 |
| 50 | $15.00 | $7.99 | $1.68 | $117.69 |
| 100 | $11.00 | $3.99 | -$0.73 | -$102.11 |
| 100 | $11.00 | $5.99 | -$0.17 | -$24.11 |
| 100 | $11.00 | $7.99 | $0.38 | $53.49 |
| 100 | $13.00 | $3.99 | $0.66 | $91.89 |
| 100 | $13.00 | $5.99 | $1.21 | $169.89 |
| 100 | $13.00 | $7.99 | $1.77 | $247.49 |
| 100 | $15.00 | $3.99 | $2.04 | $285.89 |
| 100 | $15.00 | $5.99 | $2.60 | $363.89 |
| 100 | $15.00 | $7.99 | $3.15 | $441.49 |

Attach-rate sensitivity at the default fees is the main sweep above (20%, 40%, 60%).

## Assumptions, formulas, and sources

| Item | Value | Source |
| --- | --- | --- |
| Launch branches | 35 Target / CVS / Sephora / Best Buy / Home Depot / Dick's points | `docs/same-day/branches.csv` |
| Demand cities | Newport Beach, Huntington Beach, Irvine, Costa Mesa, Tustin (plus Corona del Mar and Newport Coast ZIP centroids already in the pilot fixtures) | `packages/routing/src/fixtures/ocPilot.ts`; Tustin 92780 / 92782 are planning centroids because Tustin is not in the 21 booking ZIPs |
| WashHQ depot | 33.6846, -117.851 (placeholder) | `WASHHQ_PLACEHOLDER` in `packages/routing/src/constants.ts`. WashHQ coordinates are the Irvine placeholder (packages/routing/src/constants.ts). Re-run with --washhq-lat and --washhq-lng after Thomas enters the confirmed street address. |
| Road miles | haversine × 1.3 | `ROAD_FACTOR` |
| Speed | urban 18 mph, suburban 18 mph | repo fallback `FALLBACK_SPEED_MPH` is 18; override with `--urban-mph` / `--suburban-mph` |
| Stop time | 4 minutes | `DEFAULT_SERVICE_MINUTES` |
| Windows | 8 AM, 11 AM, 2 PM | `pickup_windows` in migration 0007 (8–11, 11–2, 2–5) |
| Capacity | 40 bags, 16 parcels | routing defaults |
| CO₂ | 400 g / vehicle mile; lb = g / 453.59237 | EPA-420-F-23-014 |
| Laundry price | 1 bag $7.00, then −$0.50 per extra bag, floor $5.00, unless `--laundry-fee` | `packages/utils/src/ladder.ts` |
| Retail fee | $5.99 unbatched, $3.99 combined bundle | `docs/same-day-stores.md` |
| Wash cost | $2.10 / bag | Planning default $2.10/bag from books test fixture 0132. Hosted wash_cost_per_bag_cents is unset until the WashHQ invoice. Override with `--washhq-cost`. |
| Stripe | 2.9% + 30¢ on Rapidual's fee | `STRIPE_FEE_BPS` / `STRIPE_FEE_FIXED_CENTS` |
| Driver payout | max(on-demand $2.50 + $0.35/min + $0.40/mile with $8 min, Prop 22 floor) | on-demand formula in routing constants; scheduled rates unset |
| Prop 22 year | 2026 | DIR minimum wage and State Treasurer mile rate, as stored in routing constants |
| Tips | excluded from Prop 22; 100% to the driver | `docs/driver-pay.md` |

Formulas:

- **roadMiles:** haversine_miles(a,b) × circuity
- **driveMinutes:** road_miles / speed_mph × 60, plus 4 service minutes per customer or store stop
- **co2Grams:** miles × 400 g (EPA passenger-vehicle factor EPA-420-F-23-014)
- **co2Lbs:** co2_grams / 453.59237
- **prop22FloorCents:** ceil(1.20 × min_wage_cents × engaged_hours + mile_cents × engaged_miles)
- **stripeCents:** round(charge_cents × 290 / 10000) + 30, applied to Rapidual's laundry fee or retail delivery fee
- **contributionCents:** revenue − Stripe − WashHQ wash cost − driver payout
- **retailRevenue:** Same-Day Stores revenue is the delivery/service fee only, not pass-through retail goods
- **driverPayout:** max(on-demand scenario pay, Prop 22 floor). Scheduled route rates are unset in docs/driver-pay.md
- **milesSaved:** unbatched laundry hub-and-spoke miles + unbatched retail point-to-point miles − model miles

Re-run after WashHQ's street address is confirmed:

```bash
node scripts/sim/oc-route-sim.mjs --washhq-lat LAT --washhq-lng LNG --markdown
```

This simulator does not write to the app, the database, or a customer receipt. Customer Impact miles and CO₂ stay unpublished until WashHQ's real address is set and a route is measured.
