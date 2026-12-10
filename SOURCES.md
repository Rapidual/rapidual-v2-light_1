# Rapidual — Sustainability Figures: Sources & Assumptions

The Environmental & Cost Savings engine (`packages/utils`, `SAVINGS_PER_BAG`)
derives every displayed number from the inputs below. **Cited** inputs have a
public source; **assumptions** are ours and should be validated (or replaced
with measured facility data) before being used in public marketing claims.

## Cited inputs
| Input | Value | Source |
|---|---|---|
| Water per home washer load (standard machine) | 20 gal (14 for ENERGY STAR) | ENERGY STAR, "Clothes Washers" — energystar.gov/products/clothes_washers |
| Home washer electricity per cycle | ~0.5–1 kWh (we use 0.7) | DOE/industry analyses of current models |
| Electric dryer electricity per cycle | ~2.5–3 kWh (we use 2.8) | DOE/industry analyses; dryers are 75–85% of laundry energy |
| Grid carbon intensity (US average) | ~0.81 lb CO₂ / kWh (2023) | US EIA, FAQ "How much CO₂ is produced per kWh?" — eia.gov |
| Residential electricity price (US average) | ~$0.16 / kWh | EIA via EPA Household Carbon Footprint Calculator assumptions |

## Assumptions (ours — validate before public claims)
| Assumption | Value | Rationale |
|---|---|---|
| Home loads per Rapidual bag | 1.5 | 12 lb standard bag ≈ 1.5 machine loads (Business Plan v4 §07) |
| Net water avoided vs home | 75% of home usage | ≈15 gal/load net — commercial tunnel washers + closed-loop reclamation (Plan §10); replace with measured facility data |
| Net energy avoided vs home | 57% of home usage | ≈2.0 kWh/load net (Plan §10: 3.5 home → 1.0–1.5 commercial); replace with measured data |
| Active time per bag | 38 min | ~25 active min per load × 1.5 loads (Plan §07) |
| Water value | $0.015 / gal | Approx. combined US water+sewer retail; varies widely by utility |
| CO₂ value | $0.05 / lb | Nominal internal carbon value (≈$110/ton) |
| Time value | $0.176 / min (~$10.6/hr) | Conservative fraction of median US wage |

## What the app shows
Customer-facing impact comes from Supabase, not from the per-bag constants above.

| Shown | Formula | Source |
|---|---|---|
| Bags washed | Sum of `orders.bag_count` where `counted_at` is set | WashHQ count |
| Store stops on your routes | Completed `retail_store_pickup` stops on a driver-day that also completed at least one of your laundry stops. A `retail_dropoff` does not count. | `stops` |
| Miles saved | `laundry_only_m + retail_only_m − combined_m` per measured dual day, your share by completed stops, ÷ 1609.344. Negative results stay negative. Failed, missing, and partial days are excluded and shown as not measured. | `route_day_distances` where status is `ok`, written by `compute-route-distances` once the WashHQ depot has coordinates |
| CO₂ | miles × `impact_factors.co2_g_per_vehicle_mile` ÷ 1000 | Assumption: 400 g CO₂ / vehicle mile, US EPA, EPA-420-F-23-014 (June 2023), https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle |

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
