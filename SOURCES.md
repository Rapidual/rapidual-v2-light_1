# Rapidual — Sustainability Figures: Sources & Assumptions

The Environmental & Cost Savings card derives every number from
`packages/utils/src/sustainability.ts`. That file is the source of truth; this
page mirrors it. **Cited** inputs have a public source. **Assumptions** are ours
and should be replaced with measured WashHQ data before public marketing claims.

All figures are **per bag, for a bag filled to the 15-lb cap**, compared with
washing and drying the same laundry at home. Lighter bags save less.

## Cited inputs
| Input | Value | Source |
|---|---|---|
| Home load size | 7 lb | DOE test load for standard-size dryers, 10 CFR 430 Subpart B, Appendix D, sec. 2.7.2 (govinfo.gov) |
| Water per home washer load | 20 gal (14 for ENERGY STAR) | ENERGY STAR, Clothes Washers (energystar.gov/products/clothes_washers) |
| Tunnel washer water | 2 gal per lb or less (upper bound used) | EPA WaterSense at Work, sec. 3.5 Laundry Equipment (epa.gov) |
| Electric dryer energy per home load | 3.8 kWh | LBL Home Energy Saver methodology, drying energy (hes-documentation.lbl.gov) |
| Grid carbon intensity, US average | 0.81 lb CO2 per kWh (2023) | US EIA FAQ id 74 (eia.gov) |
| Residential electricity price, US average | 17.30 cents per kWh (2025) | US EIA, Electricity prices (eia.gov) |

## Assumptions (ours — validate before public claims)
| Assumption | Value | Rationale |
|---|---|---|
| Bag weight | 15 lb | Published per-bag cap (Business Plan v5). A ceiling, not an average |
| WashHQ energy | 1.5 kWh per home-load equivalent | Upper end of Business Plan sec. 10 range (1.0 to 1.5); replace with metered data |
| Hands-on time per home load | 25 min | Business Plan sec. 07; no public per-load study found |
| Water value | $0.015 per gal | Approx. combined US water and sewer retail rate |
| CO2 value | $0.05 per lb | Nominal internal carbon value (about $110 per ton) |
| Time value | $0.176 per min (about $10.56 per hour) | Conservative value of personal time |

Home washer electricity (excluding water heating) is left out, which keeps the
energy figure conservative.

## Result per 15-lb bag
| Figure | Per bag | How |
|---|---|---|
| Home loads replaced | 2.14 | 15 lb / 7 lb |
| Water saved | 13 gal | 2.14 × 20 gal home, minus 15 lb × 2 gal/lb at WashHQ |
| Electricity saved | 4.9 kWh | 2.14 × 3.8 kWh home, minus 2.14 × 1.5 kWh at WashHQ |
| CO2 avoided | 4.0 lb | 4.93 kWh × 0.81 lb/kWh |
| Time back | 54 min | 2.14 × 25 min |
| Value | about $10.75 | about $1.05 is water and electricity you don't pay for; the rest is CO2 and time value |

## What the app shows
Customer-facing impact comes from Supabase, not from the per-bag constants above.

| Shown | Formula | Source |
|---|---|---|
| Bags washed | Sum of `orders.bag_count` where `counted_at` is set | WashHQ count |
| Store stops on your routes | Completed `retail_store_pickup` stops on a driver-day that also completed at least one of your laundry stops. A `retail_dropoff` does not count. | `stops` |
| Miles saved | `max(0, laundry_only_m + retail_only_m − combined_m)` per dual day, your share by completed stops, ÷ 1609.344 | `route_day_distances`, once the WashHQ depot has coordinates |
| CO₂ | miles × `impact_factors.co2_g_per_vehicle_mile` ÷ 1000 | 400 g CO₂ / vehicle mile, US EPA, EPA-420-F-23-014 (June 2023), https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle |

`SAVINGS_PER_BAG`, the dollar-equivalence rates, and `lifetimeSavings` stay in
`packages/utils` so the unit tests still describe the old model. The welcome
screen, impact page, profile line, receipt, and schedule review do not render them.

The WashHQ depot row (`depots.id = 'washhq'`) is inserted with null `lat` and
`lng`. Miles and CO₂ stay unmeasured until both coordinates are set to the real
address. Water and energy are not shown; they need measured WashHQ loads.

## Before launch
1. Set `depots.lat` and `depots.lng` for `washhq` only after the street address is confirmed. Do not guess.
2. Replace the two facility-efficiency assumptions with measured water/energy per pound before showing either number.
3. Localize the grid-carbon factor by eGRID subregion (EPA Power Profiler) if home-energy CO₂ is ever shown. The route CO₂ factor above is the EPA vehicle figure, not the grid figure.
4. Have marketing/legal review any customer-facing dollar-equivalence claim before it returns to the UI.

## What this means in-app
The value of one bag (about $10.75) is more than the bag price, almost all of it
from time. The card shows the full value, and the Real Order Price is the order
total minus that value, so it can be negative (about -$3.75 for one $7 bag;
`CAP_REAL_PRICE` is off). The checkout always shows the true charge.

## Before launch
1. Replace the WashHQ energy assumption and the 2 gal/lb water bound with
   metered per-pound data from the facility.
2. Localize the grid-carbon factor by eGRID subregion (EPA Power Profiler);
   California's grid is much cleaner than the US average.
3. Have marketing and legal review any customer-facing dollar-equivalence claims.

## Retailer logos (Link Your Retail Accounts card)

Rendered from each company's logo file on Wikimedia Commons, which credits the company as author. All are tagged there as trademarks: using them in a shipped app needs each owner's permission (usually a partner or affiliate agreement).

| Store | File |
|---|---|
| Walmart | File:Walmart_App_icon_(2025).svg (source: Walmart brand center) |
| Target | File:Target_logo.svg |
| Costco | File:Costco_Wholesale_logo_2010-10-26.svg |
| The Home Depot | File:The_Home_Depot_logo.svg |
| Best Buy | File:Best_Buy_logo_2018.svg |
| Kohl's | File:Kohl's_logo.svg |
| Bed Bath & Beyond | File:Bed_Bath_&_Beyond_logo_2024.svg |
