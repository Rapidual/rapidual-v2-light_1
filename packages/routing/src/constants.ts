/** Irvine placeholder until the real WashHQ address is set. Routing may use it. */
export const WASHHQ_PLACEHOLDER = { lat: 33.6846, lng: -117.8510 } as const;
export const WASHHQ_PLACEHOLDER_ADDRESS = "Irvine, CA 92614";
/** Primary WashHQ depot id. Extra hubs are more `depots` rows, not a code change. */
export const PRIMARY_HUB_ID = "washhq";

export const ROAD_FACTOR = 1.3;
export const FALLBACK_SPEED_MPH = 18;
export const METERS_PER_MILE = 1609.344;
export const DEFAULT_SERVICE_MINUTES = 4;
export const DEFAULT_BAGS = 40;
export const DEFAULT_PARCELS = 16;
/** Default planner shift. Any day, midnight to midnight, unless a vehicle sets its own. */
export const DEFAULT_SHIFT_START_MIN = 0;
export const DEFAULT_SHIFT_END_MIN = 24 * 60;
/** Return windows stay on the promised hours. They are not the planner shift. */
export const SCHEDULED_SHIFT_END_MIN = 18 * 60;
export const ON_DEMAND_SHIFT_END_MIN = 20 * 60;
export const INSERTION_MAX_ADDED_MINUTES = 10;
/** Default WashHQ intake until Thomas sets the real daily bag limit. Two vans of 40. */
export const DEFAULT_INTAKE_BAGS = 80;
/** Wash stage rate used until a real plant rate is set. */
export const DEFAULT_WASH_BAGS_PER_HOUR = 10;
/** Dry stage rate used until a real plant rate is set. */
export const DEFAULT_DRY_BAGS_PER_HOUR = 10;
/** Fold stage is the default bottleneck: 8 bags/hour × 10 plant hours = 80 bags. */
export const DEFAULT_FOLD_BAGS_PER_HOUR = 8;
/** WashHQ plant hours match scheduled service: 8 AM–6 PM. */
export const WASH_PLANT_OPEN_MIN = 8 * 60;
export const WASH_PLANT_CLOSE_MIN = 18 * 60;
/** Straight-line geofence for auto-arrive. Manual tap is the fallback outside this radius. */
export const GEOFENCE_METERS = 75;
/** Hosted completed stops with arrival times required before the learner leaves the default clock. */
export const MIN_ETA_SAMPLES = 8;
export const CO2_G_PER_VEHICLE_MILE = 400;
/** Documented Mapbox Matrix free tier. Routing stops calling Mapbox at this monthly element count. */
export const MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP = 100_000;
/** Mapbox Matrix calls allowed in one edge request. Later calls use the fallback matrix. */
export const MAPBOX_MATRIX_CALLS_PER_REQUEST = 25;
/** Repeated Matrix results stay reusable for this many hours. */
export const MAPBOX_MATRIX_CACHE_HOURS = 6;
/**
 * Live Mapbox Matrix timeout used only when ROUTING_MAPBOX_FALLBACK is on.
 * A slower answer is treated as unavailable and routing uses the fallback matrix.
 */
export const MAPBOX_MATRIX_TIMEOUT_MS = 2500;
/** Consecutive Mapbox failures that open the in-request circuit when the fallback switch is on. */
export const MAPBOX_CIRCUIT_TRIP_AFTER = 2;
/** Env var name for the live timeout, rate-limit, and circuit path. Unset means off. */
export const ROUTING_MAPBOX_FALLBACK_ENV = "ROUTING_MAPBOX_FALLBACK";

export const CLOSED_DATES = new Set(["2026-12-25", "2027-01-01"]);
export const EXTRA_PICKUP_DATES = new Set(["2026-12-31"]);

/** Same-day store packing lead after the store confirms. Matches shop confirm_minutes. */
export const CO_ROUTE_PACK_LEAD_MINUTES = 30;
/** Evening cutoff for same-day store pickup. Shop ordering ends at 5 PM. */
export const CO_ROUTE_EVENING_CUTOFF_MIN = 17 * 60;
/**
 * Driver-pay formula used only by the co-route benchmark.
 * From docs/on-demand-epic.md: $2.50 + $0.35/min + $0.40/mile, $8 minimum.
 * Not a customer price.
 */
export const DRIVER_TRIP_BASE_CENTS = 250;
export const DRIVER_CENTS_PER_MINUTE = 35;
export const DRIVER_CENTS_PER_MILE = 40;
export const DRIVER_TRIP_MIN_CENTS = 800;
/** Live disruption recovery stays off until this switch is turned on. */
export const ROUTING_RECOVERY_DEFAULT_ENABLED = false;
/** A driver running more than this many minutes behind triggers recovery. */
export const DRIVER_LATE_RECOVERY_MIN = 15;
/** 10x Orange County stress day: at least this many stops. */
export const OC_PILOT_10X_MIN_STOPS = 500;
/** 10x Orange County stress day: at least this many drivers. */
export const OC_PILOT_10X_MIN_DRIVERS = 20;
/** On-time floor the 10x OC stress suite must clear. */
export const OC_PILOT_10X_ON_TIME_PCT = 95;
/** Wall-clock budget for planning or recovering the 10x OC day, in milliseconds. */
export const OC_PILOT_10X_SOLVER_BUDGET_MS = 45_000;
/**
 * California statewide minimum wage. DIR MW-2026 is $16.90 from 2026-01-01.
 * DIR FAQ lists $17.40 from 2027-01-01. OC pilot cities follow the state rate.
 */
export const CA_MIN_WAGE_CENTS_2026 = 1690;
export const CA_MIN_WAGE_CENTS_2027 = 1740;
/** Prop 22 earnings guarantee is 120% of the applicable minimum wage for engaged time. */
export const PROP22_WAGE_NUMERATOR = 120;
export const PROP22_WAGE_DENOMINATOR = 100;
/**
 * Prop 22 per-mile compensation. CA State Treasurer: $0.37 in 2026, $0.38 in 2027.
 * https://www.treasurer.ca.gov/prop-22
 */
export const PROP22_MILE_CENTS_2026 = 37;
export const PROP22_MILE_CENTS_2027 = 38;
/** On-demand pay settings from migration 0055. Scheduled route pay is unset. */
export const ON_DEMAND_PAY_BASE_CENTS = 250;
export const ON_DEMAND_PAY_MINUTE_CENTS = 35;
export const ON_DEMAND_PAY_MILE_CENTS = 40;
export const ON_DEMAND_PAY_MINIMUM_CENTS = 800;
/** Published Stripe card pricing used only as an analytics estimate: 2.9% + 30¢. */
export const STRIPE_FEE_BPS = 290;
export const STRIPE_FEE_FIXED_CENTS = 30;
/** Default cap when searching Orange County fleets for a shift schedule. */
export const UNIT_ECONOMICS_MAX_DRIVERS = 8;
/** Density windows are sliced at this many minutes unless the caller sends 15–30. */
export const DENSITY_DEFAULT_WINDOW_MIN = 20;
export const DENSITY_WINDOW_MIN = 15;
export const DENSITY_WINDOW_MAX = 30;
/** A driver already routed this close to a ZIP centroid counts as nearby. */
export const DENSITY_NEARBY_MILES = 2.5;
/** Added miles at or under this, with a nearby driver, is a green window. */
export const DENSITY_GREEN_MAX_ADDED_MILES = 1.75;
/** Demand / supply at or under this is still green when a nearby driver exists. */
export const DENSITY_GREEN_MAX_PRESSURE = 1.25;
/** Demand / supply above this is a surge: no discount. */
export const DENSITY_SURGE_PRESSURE = 1.5;
/** Hard cap on a green-window discount, in cents. */
export const DENSITY_MAX_DISCOUNT_CENTS = 150;
/** Keep at least this contribution margin after a nudge discount, in cents. */
export const DENSITY_MIN_MARGIN_CENTS = 50;
/** Share of remaining contribution margin a green discount may take. */
export const DENSITY_DISCOUNT_MARGIN_SHARE = 0.35;
/** Scheduled density horizon, minutes from midnight Pacific. */
export const DENSITY_HORIZON_START_MIN = 8 * 60;
export const DENSITY_HORIZON_END_MIN = 18 * 60;
/** app_settings key. Missing row means off. */
export const ROUTING_DENSITY_SETTING = "routing_density";
/** Env switch. Unset, 0, or false means off. `1` or `true` turns the engine on. */
export const ROUTING_DENSITY_ENV = "ROUTING_DENSITY";
/** Live density quotes and nudges stay off until the setting or env switch is on. */
export const ROUTING_DENSITY_DEFAULT_ENABLED = false;
/** Shadow-mode solver replay stays off until this switch is turned on. */
export const ROUTING_SOLVER_REPLAY_DEFAULT_ENABLED = false;
/** Dispatch watchdog stays off until this switch is turned on. */
export const ROUTING_DISPATCH_WATCHDOG_DEFAULT_ENABLED = false;
/** Automatic recovery stays off until this switch is turned on. */
export const ROUTING_DISPATCH_WATCHDOG_AUTO_RECOVER_DEFAULT = false;
/** GPS silence that counts as a dropout while a driver still has open stops. */
export const GPS_DROPOUT_MINUTES = 3;
/** On-demand search with no match, same quiet window as dispatch.sql search_seconds. */
export const STUCK_DISPATCH_SEARCH_MINUTES = 5;
/** Shop delivery fee from migration 0064. Used only as fixture analytics revenue. */
export const SHOP_DELIVERY_CENTS = 599;

/** Live physical-capacity routing stays off until this switch is turned on. */
export const ROUTING_CAPACITY_DEFAULT_ENABLED = false;
/** Fixture trunk volume used only when physical capacity is on and the vehicle omits a limit. */
export const DEFAULT_TRUNK_VOLUME_LITERS = 400;
/** Fixture trunk payload used only when physical capacity is on and the vehicle omits a limit. */
export const DEFAULT_TRUNK_WEIGHT_KG = 180;
/** Fixture laundry-bag volume when a stop omits volume and physical capacity is on. */
export const DEFAULT_BAG_VOLUME_LITERS = 40;
/** Fixture laundry-bag weight when a stop omits weight and physical capacity is on. */
export const DEFAULT_BAG_WEIGHT_KG = 6;
/** Fixture retail-parcel volume when a stop omits volume and physical capacity is on. */
export const DEFAULT_PARCEL_VOLUME_LITERS = 8;
/** Fixture retail-parcel weight when a stop omits weight and physical capacity is on. */
export const DEFAULT_PARCEL_WEIGHT_KG = 2;
/** Max minutes a perishable parcel may stay in the car after store pickup. */
export const PERISHABLE_MAX_IN_CAR_MIN = 45;
/** Max minutes a fragile parcel may stay in the car after store pickup. */
export const FRAGILE_MAX_IN_CAR_MIN = 90;
/** Head-home matching starts this many minutes before shift end. */
export const HEAD_HOME_WINDOW_MIN = 30;
/** A last-window stop matches a home when the detour versus driving home is at most this many miles. */
export const HEAD_HOME_MAX_DETOUR_MILES = 4;

