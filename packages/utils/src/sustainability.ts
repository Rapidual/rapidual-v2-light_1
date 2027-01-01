/**
 * Every input behind the "Environmental & Cost Savings" card, in one place.
 *
 * Each figure is per bag, computed for a bag filled to Rapidual's published
 * 15-lb cap and compared with washing and drying the same laundry at home.
 * CITED inputs have a public source. ASSUMPTIONS are ours and should be
 * replaced with measured WashHQ data before public marketing claims.
 * SOURCES.md mirrors this file for humans.
 *
 * There's no CO2 here on purpose. That comes only from measured route miles (src/lib/impact.ts in the app).
 */

export interface SustainabilityInput {
  value: number;
  unit: string;
  kind: "cited" | "assumption";
  source: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const SUSTAINABILITY_INPUTS = {
  bagLb: {
    value: 15, unit: "lb per bag", kind: "assumption",
    source: "Rapidual's published per-bag cap (Business Plan v5). Real bags may weigh less, so figures are a ceiling.",
  },
  homeLoadLb: {
    value: 7, unit: "lb per home load", kind: "cited",
    source: "DOE clothes dryer test load for standard-size dryers, 7.00 lb (10 CFR 430 Subpart B, App. D, sec. 2.7.2). govinfo.gov",
  },
  homeWaterGalPerLoad: {
    value: 20, unit: "gal per home load", kind: "cited",
    source: "ENERGY STAR: a standard washer uses 20 gal per load (14 for certified). energystar.gov/products/clothes_washers",
  },
  facilityWaterGalPerLb: {
    value: 2, unit: "gal per lb at WashHQ", kind: "cited",
    source: "EPA WaterSense at Work, sec. 3.5: tunnel washers typically use 2 gal per lb or less. Upper bound used. epa.gov",
  },
  homeDryerKwhPerLoad: {
    value: 3.8, unit: "kWh per home load", kind: "cited",
    source: "LBL Home Energy Saver methodology: electric dryer 3.8 kWh per load. hes-documentation.lbl.gov",
  },
  facilityKwhPerHomeLoad: {
    value: 1.5, unit: "kWh per home-load equivalent at WashHQ", kind: "assumption",
    source: "Business Plan sec. 10 range for commercial processing is 1.0 to 1.5 kWh per load; upper end used. Replace with metered data.",
  },
  activeMinPerHomeLoad: {
    value: 25, unit: "active minutes per home load", kind: "assumption",
    source: "Business Plan sec. 07: loading, moving to the dryer, unloading and folding. No public per-load study found.",
  },
  electricityUsdPerKwh: {
    value: 0.173, unit: "USD per kWh", kind: "cited",
    source: "US EIA: 2025 average residential price 17.30 cents per kWh. eia.gov",
  },
  waterUsdPerGal: {
    value: 0.015, unit: "USD per gal", kind: "assumption",
    source: "Approximate combined US water and sewer retail rate; varies widely by utility.",
  },
  timeUsdPerMin: {
    value: 0.176, unit: "USD per minute", kind: "assumption",
    source: "About 10.56 USD per hour, a conservative value of personal time. Not money the customer keeps.",
  },
} as const satisfies Record<string, SustainabilityInput>;

const I = SUSTAINABILITY_INPUTS;

/** Home loads one capped bag replaces. 15 / 7 is about 2.14. */
export const HOME_LOADS_PER_BAG = I.bagLb.value / I.homeLoadLb.value;

const homeWaterPerBag = HOME_LOADS_PER_BAG * I.homeWaterGalPerLoad.value; // about 42.9 gal
const facilityWaterPerBag = I.bagLb.value * I.facilityWaterGalPerLb.value; // 30 gal
const homeKwhPerBag = HOME_LOADS_PER_BAG * I.homeDryerKwhPerLoad.value; // about 8.14 kWh
const facilityKwhPerBag = HOME_LOADS_PER_BAG * I.facilityKwhPerHomeLoad.value; // about 3.21 kWh
const netKwh = round2(Math.max(0, homeKwhPerBag - facilityKwhPerBag));

/** Net savings per capped bag versus doing it at home. */
export const SAVINGS_PER_BAG_DERIVED = {
  gallons: Math.round(Math.max(0, homeWaterPerBag - facilityWaterPerBag)), // about 13
  kwh: netKwh, // about 4.93
  minutes: Math.round(HOME_LOADS_PER_BAG * I.activeMinPerHomeLoad.value), // about 54
};

export const VALUE_RATES_DERIVED = {
  water: I.waterUsdPerGal.value,
  energy: I.electricityUsdPerKwh.value,
  time: I.timeUsdPerMin.value,
};

const loads = round2(HOME_LOADS_PER_BAG);
const usd = (n: number) => "$" + n;

/** Plain-language "how we calculate" text for each tile, built from the inputs above. */
export const SAVINGS_EXPLAINERS = {
  water:
    "A home washer uses about " + I.homeWaterGalPerLoad.value + " gal per load (ENERGY STAR), and a " +
    I.bagLb.value + "-lb bag is about " + loads + " loads (" + I.homeLoadLb.value + "-lb DOE test load). " +
    "Tunnel washers use " + I.facilityWaterGalPerLb.value + " gal per lb or less (EPA). Net: about " +
    SAVINGS_PER_BAG_DERIVED.gallons + " gal per bag.",
  energy:
    "A home electric dryer uses about " + I.homeDryerKwhPerLoad.value + " kWh per load (LBL Home Energy Saver). " +
    "We assume WashHQ uses " + I.facilityKwhPerHomeLoad.value + " kWh for the same laundry until we have metered data. " +
    "Net: about " + SAVINGS_PER_BAG_DERIVED.kwh.toFixed(1) + " kWh per bag.",
  co2:
    "We count only the miles your real routes save by carrying laundry and store orders in one trip, not an estimate. " +
    "Measuring starts once our WashHQ address is final.",
  time:
    "About " + I.activeMinPerHomeLoad.value + " hands-on minutes per home load (loading, switching, folding), times " +
    loads + " loads per bag. This is our estimate.",
  value:
    "Dollar value: electricity at " + usd(I.electricityUsdPerKwh.value) + "/kWh (EIA 2025), water at " +
    usd(I.waterUsdPerGal.value) + "/gal and time at " +
    usd(I.timeUsdPerMin.value) + "/min. Only the water and electricity are money you keep. Time is a value we assign.",
} as const;
