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
