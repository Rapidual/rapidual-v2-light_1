#!/usr/bin/env node
/**
 * Offline Orange County multi-stop route-density and unit-economics simulator.
 *
 * Standalone. Reads Rapidual's published OC branch coordinates and routing /
 * cost / CO₂ / Prop 22 assumptions from the repo (read-only). Needs no API
 * keys, no Mapbox token, and no network. Same seed, same answer.
 *
 *   node scripts/sim/oc-route-sim.mjs
 *   node scripts/sim/oc-route-sim.mjs --seed 20261227 --orders-per-day 50 --retail-attach-rate 0.4 --json
 *   node scripts/sim/oc-route-sim.mjs --markdown
 *
 * Roads are haversine miles × a configurable OC circuity factor (repo default
 * 1.30) at a configurable urban / suburban speed (repo fallback 18 mph).
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "../..");

export const LAUNCH_CHAINS = ["target", "cvs", "sephora", "best_buy", "home_depot", "dicks"];
export const LAUNCH_CITIES = ["Newport Beach", "Huntington Beach", "Irvine", "Costa Mesa", "Tustin"];
export const VOLUME_TIERS = [10, 25, 50, 100, 250];
export const ATTACH_RATES = [0.2, 0.4, 0.6];
export const WINDOWS = [
  { id: "08:00", startMin: 8 * 60, endMin: 11 * 60, label: "8 AM" },
  { id: "11:00", startMin: 11 * 60, endMin: 14 * 60, label: "11 AM" },
  { id: "14:00", startMin: 14 * 60, endMin: 17 * 60, label: "2 PM" },
];

/** Tustin is on the launch-retailer map and has a Tustin Legacy route, but it is not one of the 21 booking ZIPs. Planning centroids only. */
export const TUSTIN_PLANNING_ZIPS = {
  "92780": { lat: 33.7458, lng: -117.8262, city: "Tustin" },
  "92782": { lat: 33.7361, lng: -117.8008, city: "Tustin" },
};

const URBAN_CITIES = new Set(["Newport Beach", "Huntington Beach", "Costa Mesa", "Corona del Mar", "Newport Coast"]);

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function haversineMiles(a, b) {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return R * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roadMiles(a, b, circuity) {
  return haversineMiles(a, b) * circuity;
}

export function bagTierCents(bags, ladder) {
  const n = Math.max(1, Math.floor(bags));
  return Math.max(ladder.floorCents, ladder.baseCents - ladder.stepCents * (n - 1));
}

export function bagSubtotalCents(bags, ladder) {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  return n > 0 ? n * bagTierCents(n, ladder) : 0;
}

/** Same formula as packages/routing/src/economics.ts prop22FloorCents. */
export function prop22FloorCents(engagedSeconds, engagedMeters, rates, metersPerMile) {
  const seconds = Math.max(0, engagedSeconds);
  const meters = Math.max(0, engagedMeters);
  const wage = (rates.wageNumerator * rates.minWageCents * seconds) / (rates.wageDenominator * 3600);
  const miles = meters / metersPerMile;
  return Math.ceil(wage + rates.mileCents * miles);
}

/** Same formula as packages/routing/src/economics.ts stripeCardFeeCents. */
export function stripeCardFeeCents(amountCents, stripe) {
  if (amountCents <= 0) return 0;
  return Math.round((amountCents * stripe.bps) / 10_000) + stripe.fixedCents;
}

export function onDemandPayCents(engagedSeconds, engagedMeters, pay, metersPerMile) {
  const minutes = Math.max(0, engagedSeconds) / 60;
  const miles = Math.max(0, engagedMeters) / metersPerMile;
  return Math.max(pay.minimumCents, Math.ceil(pay.baseCents + pay.minuteCents * minutes + pay.mileCents * miles));
}

export function contributionCents({ revenueCents, stripeCents, washCents, driverCents }) {
  return revenueCents - stripeCents - washCents - driverCents;
}

function readRepo(rel) {
  return readFileSync(resolve(REPO_ROOT, rel), "utf8");
}

function matchNumber(src, name, fallback) {
  const m = src.match(new RegExp(`export const ${name} = ([0-9._]+)`));
  return m ? Number(m[1].replaceAll("_", "")) : fallback;
}

function matchLatLng(src, name, fallback) {
  const m = src.match(new RegExp(`${name} = \\{ lat: ([0-9.+-]+), lng: ([0-9.+-]+)`));
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : fallback;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((v) => v !== "")) rows.push(row);
  }
  return rows;
}

export function loadLaunchBranches(csvText = readRepo("docs/same-day/branches.csv")) {
  const rows = parseCsv(csvText);
  const header = rows[0].map((h) => h.trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const branches = [];
  for (const row of rows.slice(1)) {
    const chain = row[idx.retailer];
    if (!LAUNCH_CHAINS.includes(chain)) continue;
    const lat = Number(row[idx.lat]);
    const lng = Number(row[idx.lng]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    branches.push({
      chain,
      address: row[idx.address],
      city: row[idx.city],
      zip: row[idx.zip],
      lat,
      lng,
    });
  }
  return branches;
}

export function loadZipPoints(src = readRepo("packages/routing/src/fixtures/ocPilot.ts")) {
  const points = {};
  const re = /"(\d{5})": \{ lat: ([0-9.+-]+), lng: ([0-9.+-]+), city: "([^"]+)" \}/g;
  let m;
  while ((m = re.exec(src))) {
    points[m[1]] = { lat: Number(m[2]), lng: Number(m[3]), city: m[4] };
  }
  return { ...points, ...TUSTIN_PLANNING_ZIPS };
}

export function loadAssumptions() {
  const constants = readRepo("packages/routing/src/constants.ts");
  const ladderSrc = readRepo("packages/utils/src/ladder.ts");
  const sameDay = readRepo("docs/same-day-stores.md");
  const delivery = sameDay.match(/`delivery_cents` \| (\d+)/);
  const bundle = sameDay.match(/`bundle_cents`, `bundle_detour_miles` \| (\d+), ([0-9.]+)/);
  const zipPoints = loadZipPoints();
  const branches = loadLaunchBranches();
  return {
    sources: {
      branches: "docs/same-day/branches.csv",
      constants: "packages/routing/src/constants.ts",
      zipPoints: "packages/routing/src/fixtures/ocPilot.ts",
      ladder: "packages/utils/src/ladder.ts",
      sameDay: "docs/same-day-stores.md",
      prop22: "docs/driver-pay.md and packages/routing/src/economics.ts",
      co2: "US EPA EPA-420-F-23-014, cited in docs/unit-economics.md and packages/routing/src/constants.ts",
    },
    washhq: {
      ...matchLatLng(constants, "WASHHQ_PLACEHOLDER", { lat: 33.6846, lng: -117.851 }),
      address: "Irvine, CA 92614",
      placeholder: true,
    },
    circuity: matchNumber(constants, "ROAD_FACTOR", 1.3),
    fallbackSpeedMph: matchNumber(constants, "FALLBACK_SPEED_MPH", 18),
    metersPerMile: matchNumber(constants, "METERS_PER_MILE", 1609.344),
    serviceMinutes: matchNumber(constants, "DEFAULT_SERVICE_MINUTES", 4),
    bagsCapacity: matchNumber(constants, "DEFAULT_BAGS", 40),
    parcelsCapacity: matchNumber(constants, "DEFAULT_PARCELS", 16),
    shiftStartMin: matchNumber(constants, "DEFAULT_SHIFT_START_MIN", 480),
    shiftEndMin: matchNumber(constants, "SCHEDULED_SHIFT_END_MIN", 1080),
    co2GramsPerMile: matchNumber(constants, "CO2_G_PER_VEHICLE_MILE", 400),
    stripe: {
      bps: matchNumber(constants, "STRIPE_FEE_BPS", 290),
      fixedCents: matchNumber(constants, "STRIPE_FEE_FIXED_CENTS", 30),
    },
    shopDeliveryCents: matchNumber(constants, "SHOP_DELIVERY_CENTS", 599),
    retailDeliveryCents: delivery ? Number(delivery[1]) : 599,
    retailBundleCents: bundle ? Number(bundle[1]) : 399,
    retailBundleDetourMiles: bundle ? Number(bundle[2]) : 2,
    ladder: {
      baseCents: matchNumber(ladderSrc, "BAG_BASE_CENTS", 700),
      stepCents: matchNumber(ladderSrc, "BAG_STEP_CENTS", 50),
      floorCents: matchNumber(ladderSrc, "BAG_FLOOR_CENTS", 500),
    },
    pay: {
      baseCents: matchNumber(constants, "ON_DEMAND_PAY_BASE_CENTS", 250),
      minuteCents: matchNumber(constants, "ON_DEMAND_PAY_MINUTE_CENTS", 35),
      mileCents: matchNumber(constants, "ON_DEMAND_PAY_MILE_CENTS", 40),
      minimumCents: matchNumber(constants, "ON_DEMAND_PAY_MINIMUM_CENTS", 800),
    },
    prop22: {
      2026: {
        year: 2026,
        minWageCents: matchNumber(constants, "CA_MIN_WAGE_CENTS_2026", 1690),
        mileCents: matchNumber(constants, "PROP22_MILE_CENTS_2026", 37),
        wageNumerator: matchNumber(constants, "PROP22_WAGE_NUMERATOR", 120),
        wageDenominator: matchNumber(constants, "PROP22_WAGE_DENOMINATOR", 100),
      },
      2027: {
        year: 2027,
        minWageCents: matchNumber(constants, "CA_MIN_WAGE_CENTS_2027", 1740),
        mileCents: matchNumber(constants, "PROP22_MILE_CENTS_2027", 38),
        wageNumerator: matchNumber(constants, "PROP22_WAGE_NUMERATOR", 120),
        wageDenominator: matchNumber(constants, "PROP22_WAGE_DENOMINATOR", 100),
      },
    },
    zipPoints,
    branches,
    homeScatterMiles: 0.8,
    /** Books tests use 210¢ as a fixture. Hosted wash_cost_per_bag_cents stays unset until the WashHQ invoice. */
    defaultWashCostCents: 210,
    defaultTipCents: 0,
    defaultFixedOpsCents: 0,
    defaultSeed: 20261227,
    defaultTrials: 8,
    stopsPerDriver: 20,
  };
}

function dollarsToCents(value, flag) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} must be a non-negative number`);
  return Math.round(n * 100);
}

export function parseArgs(argv) {
  const out = {
    seed: null,
    ordersPerDay: null,
    retailAttachRate: null,
    laundryFeeCents: null,
    retailFeeCents: null,
    washhqCostCents: null,
    washhqLat: null,
    washhqLng: null,
    circuity: null,
    urbanMph: null,
    suburbanMph: null,
    speedMph: null,
    trials: null,
    year: 2026,
    tipCents: null,
    fixedOpsCents: null,
    json: false,
    markdown: false,
    csv: false,
    help: false,
    sweep: true,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`${arg} needs a value`);
      return v;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--markdown") out.markdown = true;
    else if (arg === "--csv") out.csv = true;
    else if (arg === "--seed") out.seed = Number(next());
    else if (arg === "--orders-per-day") {
      out.ordersPerDay = Number(next());
      out.sweep = false;
    } else if (arg === "--retail-attach-rate") out.retailAttachRate = Number(next());
    else if (arg === "--laundry-fee") out.laundryFeeCents = dollarsToCents(next(), "--laundry-fee");
    else if (arg === "--retail-fee") out.retailFeeCents = dollarsToCents(next(), "--retail-fee");
    else if (arg === "--washhq-cost") out.washhqCostCents = dollarsToCents(next(), "--washhq-cost");
    else if (arg === "--washhq-lat") out.washhqLat = Number(next());
    else if (arg === "--washhq-lng") out.washhqLng = Number(next());
    else if (arg === "--circuity") out.circuity = Number(next());
    else if (arg === "--urban-mph") out.urbanMph = Number(next());
    else if (arg === "--suburban-mph") out.suburbanMph = Number(next());
    else if (arg === "--speed-mph") out.speedMph = Number(next());
    else if (arg === "--trials") out.trials = Number(next());
    else if (arg === "--year") out.year = Number(next());
    else if (arg === "--tip") out.tipCents = dollarsToCents(next(), "--tip");
    else if (arg === "--fixed-ops-per-day") out.fixedOpsCents = dollarsToCents(next(), "--fixed-ops-per-day");
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (out.seed != null && !Number.isFinite(out.seed)) throw new Error("--seed must be a number");
  if (out.ordersPerDay != null && (!Number.isInteger(out.ordersPerDay) || out.ordersPerDay < 1)) {
    throw new Error("--orders-per-day must be a positive integer");
  }
  if (out.retailAttachRate != null && (out.retailAttachRate < 0 || out.retailAttachRate > 1)) {
    throw new Error("--retail-attach-rate must be between 0 and 1");
  }
  if (out.year !== 2026 && out.year !== 2027) throw new Error("--year must be 2026 or 2027");
  return out;
}

export function usage() {
  return `usage: node scripts/sim/oc-route-sim.mjs [flags]

  --seed N                 deterministic RNG seed (default ${20261227})
  --orders-per-day N       laundry households that day (omit to sweep 10/25/50/100/250)
  --retail-attach-rate R   share of households that also get a Same-Day Stores order (0-1)
  --laundry-fee DOLLARS    flat laundry revenue per order (default: bag ladder)
  --retail-fee DOLLARS     Same-Day Stores delivery fee Rapidual keeps (default $5.99; combined uses $3.99 bundle unless this is set)
  --washhq-cost DOLLARS    wash cost per bag (default $2.10 planning fixture; hosted invoice is unset)
  --washhq-lat LAT         override WashHQ latitude (placeholder until Thomas confirms the street address)
  --washhq-lng LNG         override WashHQ longitude
  --circuity F             OC road factor on haversine miles (default 1.30)
  --speed-mph MPH          set both urban and suburban speed
  --urban-mph MPH          coastal / denser cities (default: repo fallback 18)
  --suburban-mph MPH       Irvine and Tustin (default: repo fallback 18)
  --trials N               Monte Carlo days per cell (default 8)
  --year 2026|2027         Prop 22 rate year (default 2026)
  --tip DOLLARS            tip per order, paid entirely to the driver
  --fixed-ops-per-day D    daily fixed ops to cover (default $0; hosted figure is unset)
  --json                   print JSON
  --markdown               print the executive report
  --csv                    print the sweep as CSV
  --help                   this text
`;
}

function citySpeed(city, cfg) {
  return URBAN_CITIES.has(city) ? cfg.urbanMph : cfg.suburbanMph;
}

function legSpeed(a, b, cfg) {
  return (citySpeed(a.city ?? "Irvine", cfg) + citySpeed(b.city ?? "Irvine", cfg)) / 2;
}

function demandZips(zipPoints) {
  return Object.entries(zipPoints)
    .filter(([, p]) => LAUNCH_CITIES.includes(p.city) || p.city === "Corona del Mar" || p.city === "Newport Coast")
    .map(([zip, p]) => ({ zip, ...p }));
}

function scatterDoor(origin, roll, miles) {
  const far = miles * Math.sqrt(roll());
  const turn = roll() * 2 * Math.PI;
  return {
    lat: origin.lat + (far * Math.cos(turn)) / 69,
    lng: origin.lng + (far * Math.sin(turn)) / 57.4,
  };
}

function nearestBranch(branches, chain, door, circuity) {
  const pool = branches.filter((b) => b.chain === chain);
  return pool.reduce((best, b) => (roadMiles(b, door, circuity) < roadMiles(best, door, circuity) ? b : best));
}

function pickBranch(branches, chain, door, depot, circuity) {
  const pool = branches.filter((b) => b.chain === chain);
  return pool.reduce((best, b) => {
    const score = roadMiles(depot, b, circuity) + roadMiles(b, door, circuity);
    const bestScore = roadMiles(depot, best, circuity) + roadMiles(best, door, circuity);
    return score < bestScore ? b : best;
  });
}

export function makeDay({ ordersPerDay, attachRate, seed, zipPoints, branches, depot, circuity, homeScatterMiles }) {
  const roll = mulberry32((seed >>> 0) + ordersPerDay * 1009);
  const attachRoll = mulberry32((seed >>> 0) + ordersPerDay * 1009 + 7919);
  const zips = demandZips(zipPoints);
  const wants = Math.round(ordersPerDay * attachRate);
  const orders = [];
  for (let i = 0; i < ordersPerDay; i += 1) {
    const zip = zips[i % zips.length];
    const door = scatterDoor(zip, roll, homeScatterMiles);
    const bags = 1 + Math.floor(roll() * 3);
    const pickup = i % 2 === 0;
    const attached = Math.floor(((i + 1) * wants) / ordersPerDay) > Math.floor((i * wants) / ordersPerDay);
    const chain = LAUNCH_CHAINS[Math.floor(attachRoll() * LAUNCH_CHAINS.length)];
    const branch = attached ? pickBranch(branches, chain, door, depot, circuity) : null;
    orders.push({
      id: `o${i}`,
      zip: zip.zip,
      city: zip.city,
      door: { ...door, city: zip.city },
      pickup,
      bags,
      window: WINDOWS[i % WINDOWS.length],
      retail: attached
        ? {
            chain,
            branch: { lat: branch.lat, lng: branch.lng, city: branch.city, chain: branch.chain, address: branch.address },
          }
        : null,
    });
  }
  return orders;
}

function splitDrivers(orders, stopsPerDriver) {
  const cars = Math.max(1, Math.ceil(orders.length / stopsPerDriver));
  const sorted = [...orders].sort((a, b) => a.door.lng - b.door.lng || a.door.lat - b.door.lat || a.id.localeCompare(b.id));
  const each = Math.ceil(sorted.length / cars);
  return Array.from({ length: cars }, (_, i) => sorted.slice(i * each, (i + 1) * each)).filter((c) => c.length);
}

function emptyTally() {
  return { miles: 0, minutes: 0, stops: 0, drivers: 0, engagedSeconds: 0, engagedMeters: 0, scenarioPayCents: 0, depotSeq: 0 };
}

function addLeg(tally, from, to, cfg) {
  const miles = roadMiles(from, to, cfg.circuity);
  const mph = Math.max(1, legSpeed(from, to, cfg));
  const minutes = (miles / mph) * 60;
  tally.miles += miles;
  tally.minutes += minutes;
  return { miles, minutes };
}

function finishStop(tally, cfg) {
  tally.stops += 1;
  tally.minutes += cfg.serviceMinutes;
}

function meters(miles, metersPerMile) {
  return miles * metersPerMile;
}

function closeRoute(tally, cfg) {
  const seconds = tally._routeMinutes * 60;
  const routeMeters = meters(tally._routeMiles, cfg.metersPerMile);
  tally.engagedSeconds += seconds;
  tally.engagedMeters += routeMeters;
  tally.scenarioPayCents += onDemandPayCents(seconds, routeMeters, cfg.pay, cfg.metersPerMile);
  tally._routeMinutes = 0;
  tally._routeMiles = 0;
}

function startRoute(tally) {
  tally.drivers += 1;
  tally._routeMinutes = 0;
  tally._routeMiles = 0;
}

function travel(tally, from, to, cfg) {
  const leg = addLeg(tally, from, to, cfg);
  tally._routeMinutes += leg.minutes;
  tally._routeMiles += leg.miles;
  return to;
}

function service(tally, cfg) {
  finishStop(tally, cfg);
  tally._routeMinutes += cfg.serviceMinutes;
}

/** Dedicated hub-and-spoke: each laundry order is WashHQ → door → WashHQ. */
export function simulateLaundryUnbatched(orders, depot, cfg) {
  const tally = emptyTally();
  for (const order of orders) {
    startRoute(tally);
    let pos = depot;
    pos = travel(tally, pos, order.door, cfg);
    service(tally, cfg);
    travel(tally, pos, depot, cfg);
    closeRoute(tally, cfg);
  }
  return tally;
}

/** DoorDash / Instacart style: each retail order is its own store → door trip, with hub deadhead, no batching. */
export function simulateRetailUnbatched(orders, depot, cfg) {
  const tally = emptyTally();
  for (const order of orders.filter((o) => o.retail)) {
    startRoute(tally);
    let pos = depot;
    pos = travel(tally, pos, order.retail.branch, cfg);
    service(tally, cfg);
    pos = travel(tally, pos, order.door, cfg);
    service(tally, cfg);
    travel(tally, pos, depot, cfg);
    closeRoute(tally, cfg);
  }
  return tally;
}

function tourLength(sequence, depot, cfg) {
  let miles = 0;
  let pos = depot;
  for (const stop of sequence) {
    miles += roadMiles(pos, stop.point, cfg.circuity);
    pos = stop.point;
  }
  miles += roadMiles(pos, depot, cfg.circuity);
  return miles;
}

function nearestNeighbor(stops, depot, cfg, eligible) {
  const remaining = [...stops];
  const sequence = [];
  let pos = depot;
  const state = eligible.init();
  while (remaining.length) {
    let bestI = -1;
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      if (!eligible.canTake(remaining[i], state)) continue;
      const d = roadMiles(pos, remaining[i].point, cfg.circuity);
      if (d < bestD - 1e-12 || (Math.abs(d - bestD) <= 1e-12 && remaining[i].id < remaining[bestI]?.id)) {
        bestD = d;
        bestI = i;
      }
    }
    if (bestI < 0) {
      const depotStop = eligible.forceDepot?.(state, depot);
      if (!depotStop) break;
      sequence.push(depotStop);
      eligible.take(depotStop, state);
      pos = depot;
      continue;
    }
    const next = remaining.splice(bestI, 1)[0];
    sequence.push(next);
    eligible.take(next, state);
    pos = next.point;
  }
  return sequence;
}

function twoOpt(sequence, depot, cfg, valid) {
  let best = sequence.slice();
  let bestMiles = tourLength(best, depot, cfg);
  let improved = true;
  let passes = 0;
  const maxPasses = best.length > 80 ? 4 : 12;
  while (improved && passes < maxPasses) {
    improved = false;
    passes += 1;
    for (let i = 0; i < best.length - 1; i += 1) {
      for (let k = i + 1; k < best.length; k += 1) {
        const next = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (valid && !valid(next)) continue;
        const miles = tourLength(next, depot, cfg);
        if (miles + 1e-9 < bestMiles) {
          best = next;
          bestMiles = miles;
          improved = true;
        }
      }
    }
  }
  return best;
}

function laundryStops(orders) {
  return orders.map((o) => ({
    id: `${o.id}-l`,
    kind: o.pickup ? "laundry_pickup" : "laundry_return",
    point: o.door,
    bags: o.bags,
    orderId: o.id,
  }));
}

function retailStops(orders) {
  const stops = [];
  for (const o of orders) {
    if (!o.retail) continue;
    stops.push({
      id: `${o.id}-s`,
      kind: "retail_store_pickup",
      point: o.retail.branch,
      bags: 0,
      parcels: 1,
      orderId: o.id,
    });
    stops.push({
      id: `${o.id}-d`,
      kind: "retail_dropoff",
      point: o.door,
      bags: 0,
      parcels: 1,
      orderId: o.id,
    });
  }
  return stops;
}

function laundryEligible(cfg) {
  return {
    init: () => ({ load: 0, picked: new Set(), depotSeq: 0 }),
    canTake(stop, state) {
      if (stop.kind === "depot") return state.load > 0;
      if (stop.kind === "laundry_return") return true;
      if (stop.kind === "laundry_pickup") return state.load + stop.bags <= cfg.bagsCapacity;
      return false;
    },
    take(stop, state) {
      if (stop.kind === "depot") state.load = 0;
      else if (stop.kind === "laundry_pickup") state.load += stop.bags;
    },
    forceDepot(state, depot) {
      if (state.load <= 0) return null;
      state.depotSeq = (state.depotSeq ?? 0) + 1;
      return { id: `depot-${state.depotSeq}`, kind: "depot", point: depot, bags: 0 };
    },
  };
}

function combinedEligible(cfg) {
  return {
    init: () => ({ load: 0, parcels: 0, pickedStores: new Set(), depotSeq: 0 }),
    canTake(stop, state) {
      if (stop.kind === "depot") return state.load > 0;
      if (stop.kind === "laundry_return") return true;
      if (stop.kind === "laundry_pickup") return state.load + stop.bags <= cfg.bagsCapacity;
      if (stop.kind === "retail_store_pickup") return state.parcels + 1 <= cfg.parcelsCapacity;
      if (stop.kind === "retail_dropoff") return state.pickedStores.has(stop.orderId);
      return false;
    },
    take(stop, state) {
      if (stop.kind === "depot") state.load = 0;
      else if (stop.kind === "laundry_pickup") state.load += stop.bags;
      else if (stop.kind === "retail_store_pickup") {
        state.parcels += 1;
        state.pickedStores.add(stop.orderId);
      } else if (stop.kind === "retail_dropoff") state.parcels -= 1;
    },
    forceDepot(state, depot) {
      if (state.load <= 0) return null;
      state.depotSeq += 1;
      return { id: `depot-${state.depotSeq}`, kind: "depot", point: depot, bags: 0 };
    },
  };
}

function retailEligible(cfg) {
  return {
    init: () => ({ parcels: 0, pickedStores: new Set() }),
    canTake(stop, state) {
      if (stop.kind === "retail_store_pickup") return state.parcels + 1 <= cfg.parcelsCapacity;
      if (stop.kind === "retail_dropoff") return state.pickedStores.has(stop.orderId);
      return false;
    },
    take(stop, state) {
      if (stop.kind === "retail_store_pickup") {
        state.parcels += 1;
        state.pickedStores.add(stop.orderId);
      } else if (stop.kind === "retail_dropoff") state.parcels -= 1;
    },
  };
}

function precedenceOk(sequence) {
  const picked = new Set();
  for (const stop of sequence) {
    if (stop.kind === "retail_store_pickup") picked.add(stop.orderId);
    if (stop.kind === "retail_dropoff" && !picked.has(stop.orderId)) return false;
  }
  return true;
}

function driveSequence(sequence, depot, cfg) {
  const tally = emptyTally();
  startRoute(tally);
  let pos = depot;
  for (const stop of sequence) {
    pos = travel(tally, pos, stop.point, cfg);
    if (stop.kind !== "depot") service(tally, cfg);
  }
  travel(tally, pos, depot, cfg);
  closeRoute(tally, cfg);
  return tally;
}

function mergeTally(into, add) {
  into.miles += add.miles;
  into.minutes += add.minutes;
  into.stops += add.stops;
  into.drivers += add.drivers;
  into.engagedSeconds += add.engagedSeconds;
  into.engagedMeters += add.engagedMeters;
  into.scenarioPayCents += add.scenarioPayCents;
  return into;
}

function planBatched(stops, depot, cfg, eligible, unbatchedMiles) {
  const sequence = nearestNeighbor(stops, depot, cfg, eligible);
  const improved = twoOpt(sequence, depot, cfg, precedenceOk);
  const planned = driveSequence(improved, depot, cfg);
  if (planned.miles <= unbatchedMiles + 1e-6) return planned;
  return null;
}

function driveLaundryBatchedCar(orders, depot, cfg) {
  const unbatched = simulateLaundryUnbatched(orders, depot, cfg);
  const stops = laundryStops(orders);
  const planned = planBatched(stops, depot, cfg, laundryEligible(cfg), unbatched.miles);
  return planned ?? unbatched;
}

function driveRetailBatchedCar(orders, depot, cfg) {
  const retailOrders = orders.filter((o) => o.retail);
  if (!retailOrders.length) return emptyTally();
  const unbatched = simulateRetailUnbatched(retailOrders, depot, cfg);
  const stops = retailStops(retailOrders);
  const planned = planBatched(stops, depot, cfg, retailEligible(cfg), unbatched.miles);
  return planned ?? unbatched;
}

function driveCombinedCar(orders, depot, cfg) {
  const laundryUnbatched = simulateLaundryUnbatched(orders, depot, cfg);
  const retailUnbatched = simulateRetailUnbatched(orders, depot, cfg);
  const unbatchedMiles = laundryUnbatched.miles + retailUnbatched.miles;
  const stops = [...laundryStops(orders), ...retailStops(orders)];
  const planned = planBatched(stops, depot, cfg, combinedEligible(cfg), unbatchedMiles);
  if (planned) return planned;
  const fallback = emptyTally();
  mergeTally(fallback, laundryUnbatched);
  mergeTally(fallback, retailUnbatched);
  return fallback;
}

function simulateWindows(orders, depot, cfg, driveCar) {
  const total = emptyTally();
  for (const window of WINDOWS) {
    const slice = orders.filter((o) => o.window.id === window.id);
    if (!slice.length) continue;
    for (const car of splitDrivers(slice, cfg.stopsPerDriver)) {
      mergeTally(total, driveCar(car, depot, cfg));
    }
  }
  return total;
}

export function simulateLaundryOnly(orders, depot, cfg) {
  return simulateWindows(orders, depot, cfg, driveLaundryBatchedCar);
}

export function simulateRetailBatched(orders, depot, cfg) {
  return simulateWindows(orders, depot, cfg, driveRetailBatchedCar);
}

export function simulateCombined(orders, depot, cfg) {
  return simulateWindows(orders, depot, cfg, driveCombinedCar);
}

function moneyForDay(orders, model, tally, cfg) {
  const laundryOrders = orders.length;
  const retailOrders = orders.filter((o) => o.retail).length;
  const bags = orders.reduce((n, o) => n + o.bags, 0);
  let revenueCents = 0;
  let washCents = 0;
  let stripeCents = 0;
  if (model !== "unbatched_retail") {
    for (const o of orders) {
      const fee = cfg.laundryFeeCents ?? bagSubtotalCents(o.bags, cfg.ladder);
      revenueCents += fee;
      stripeCents += stripeCardFeeCents(fee, cfg.stripe);
    }
    washCents = bags * cfg.washhqCostCents;
  }
  if (model !== "laundry_only") {
    const fee = model === "combined" ? cfg.combinedRetailFeeCents : cfg.retailFeeCents;
    for (let i = 0; i < retailOrders; i += 1) {
      revenueCents += fee;
      stripeCents += stripeCardFeeCents(fee, cfg.stripe);
    }
  }
  const rates = cfg.prop22[cfg.year];
  const floorCents = prop22FloorCents(tally.engagedSeconds, tally.engagedMeters, rates, cfg.metersPerMile);
  // Scheduled route rates are unset in the repo. Driver cost is the higher of the
  // published on-demand scenario applied per driver-route and the Prop 22 floor.
  const driverScenarioCents = tally.scenarioPayCents;
  const driverPayoutCents = Math.max(driverScenarioCents, floorCents);
  const tipsCents = cfg.tipCents * (model === "unbatched_retail" ? retailOrders : laundryOrders + (model === "combined" ? retailOrders : 0));
  const hours = tally.engagedSeconds / 3600;
  const orderCount = model === "laundry_only" ? laundryOrders : model === "unbatched_retail" ? retailOrders : laundryOrders + retailOrders;
  const cm = contributionCents({
    revenueCents,
    stripeCents,
    washCents,
    driverCents: driverPayoutCents,
  });
  return {
    laundryOrders,
    retailOrders,
    orderCount,
    bags: model === "unbatched_retail" ? 0 : bags,
    revenueCents,
    stripeCents,
    washCents,
    prop22FloorCents: floorCents,
    driverScenarioCents,
    driverPayoutCents,
    prop22TopUpCents: Math.max(0, floorCents - driverScenarioCents),
    prop22Compliant: driverPayoutCents + 1e-9 >= floorCents,
    tipsCents,
    contributionCents: cm,
    contributionPerOrderCents: orderCount ? cm / orderCount : 0,
    hours,
    miles: tally.miles,
    stops: tally.stops,
    drivers: tally.drivers,
    stopsPerHour: hours > 0 ? tally.stops / hours : 0,
    milesPerOrder: orderCount ? tally.miles / orderCount : 0,
    engagedHours: hours,
    engagedMiles: tally.miles,
    grossDriverPayPerHour: hours > 0 ? driverPayoutCents / 100 / hours : 0,
    effectiveDriverPayPerHourNoTips: hours > 0 ? driverPayoutCents / 100 / hours : 0,
    effectiveDriverPayPerHourWithTips: hours > 0 ? (driverPayoutCents + tipsCents) / 100 / hours : 0,
    co2Grams: tally.miles * cfg.co2GramsPerMile,
    co2Lbs: (tally.miles * cfg.co2GramsPerMile) / 453.59237,
  };
}

function withMilesSaved(metrics, unbatchedMiles) {
  const saved = unbatchedMiles - metrics.miles;
  return {
    ...metrics,
    unbatchedMiles,
    milesSavedVsUnbatched: saved,
    pctMilesSavedVsUnbatched: unbatchedMiles > 0 ? saved / unbatchedMiles : 0,
    co2SavedGrams: saved * metrics.co2Grams / (metrics.miles || 1),
    co2SavedLbs: (saved * (metrics.miles ? metrics.co2Grams / metrics.miles : 0)) / 453.59237,
  };
}

export function simulateDay(orders, depot, cfg) {
  const laundryOnly = simulateLaundryOnly(orders, depot, cfg);
  const retailUnbatched = simulateRetailUnbatched(orders, depot, cfg);
  const laundryUnbatched = simulateLaundryUnbatched(orders, depot, cfg);
  const combined = simulateCombined(orders, depot, cfg);
  const unbatchedWorkMiles = laundryUnbatched.miles + retailUnbatched.miles;
  const laundryMetrics = withMilesSaved(moneyForDay(orders, "laundry_only", laundryOnly, cfg), laundryUnbatched.miles);
  const retailMetrics = withMilesSaved(moneyForDay(orders, "unbatched_retail", retailUnbatched, cfg), retailUnbatched.miles);
  const combinedMetrics = withMilesSaved(moneyForDay(orders, "combined", combined, cfg), unbatchedWorkMiles);
  return {
    laundryUnbatchedMiles: laundryUnbatched.miles,
    retailUnbatchedMiles: retailUnbatched.miles,
    unbatchedWorkMiles,
    laundryOnly: laundryMetrics,
    unbatchedRetail: retailMetrics,
    combined: combinedMetrics,
  };
}

function mean(values) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function averageDays(days) {
  const keys = [
    "laundryOrders", "retailOrders", "orderCount", "bags", "revenueCents", "stripeCents", "washCents",
    "prop22FloorCents", "driverScenarioCents", "driverPayoutCents", "prop22TopUpCents", "tipsCents",
    "contributionCents", "contributionPerOrderCents", "hours", "miles", "stops", "drivers", "stopsPerHour",
    "milesPerOrder", "engagedHours", "engagedMiles", "grossDriverPayPerHour", "effectiveDriverPayPerHourNoTips",
    "effectiveDriverPayPerHourWithTips", "co2Grams", "co2Lbs", "unbatchedMiles", "milesSavedVsUnbatched",
    "pctMilesSavedVsUnbatched", "co2SavedGrams", "co2SavedLbs",
  ];
  const out = {};
  for (const key of keys) out[key] = mean(days.map((d) => d[key]));
  out.prop22Compliant = days.every((d) => d.prop22Compliant);
  return out;
}

function resolveConfig(args, assumptions) {
  const speed = args.speedMph ?? assumptions.fallbackSpeedMph;
  const depot = {
    lat: args.washhqLat ?? assumptions.washhq.lat,
    lng: args.washhqLng ?? assumptions.washhq.lng,
    city: "Irvine",
    placeholder: args.washhqLat == null && args.washhqLng == null,
  };
  const retailFeeCents = args.retailFeeCents ?? assumptions.retailDeliveryCents;
  return {
    ...assumptions,
    circuity: args.circuity ?? assumptions.circuity,
    urbanMph: args.urbanMph ?? speed,
    suburbanMph: args.suburbanMph ?? speed,
    laundryFeeCents: args.laundryFeeCents,
    retailFeeCents,
    combinedRetailFeeCents: args.retailFeeCents ?? assumptions.retailBundleCents,
    washhqCostCents: args.washhqCostCents ?? assumptions.defaultWashCostCents,
    tipCents: args.tipCents ?? assumptions.defaultTipCents,
    fixedOpsCents: args.fixedOpsCents ?? assumptions.defaultFixedOpsCents,
    year: args.year ?? 2026,
    seed: args.seed ?? assumptions.defaultSeed,
    trials: args.trials ?? assumptions.defaultTrials,
    depot,
  };
}

export function runScenario({ ordersPerDay, attachRate, cfg, assumptions }) {
  const days = [];
  for (let t = 0; t < cfg.trials; t += 1) {
    const orders = makeDay({
      ordersPerDay,
      attachRate,
      seed: cfg.seed + t * 17,
      zipPoints: assumptions.zipPoints,
      branches: assumptions.branches,
      depot: cfg.depot,
      circuity: cfg.circuity,
      homeScatterMiles: assumptions.homeScatterMiles,
    });
    days.push(simulateDay(orders, cfg.depot, cfg));
  }
  return {
    ordersPerDay,
    attachRate,
    trials: cfg.trials,
    laundryUnbatchedMiles: mean(days.map((d) => d.laundryUnbatchedMiles)),
    retailUnbatchedMiles: mean(days.map((d) => d.retailUnbatchedMiles)),
    unbatchedWorkMiles: mean(days.map((d) => d.unbatchedWorkMiles)),
    laundryOnly: averageDays(days.map((d) => d.laundryOnly)),
    unbatchedRetail: averageDays(days.map((d) => d.unbatchedRetail)),
    combined: averageDays(days.map((d) => d.combined)),
  };
}

function breakEven(cells, cfg) {
  const combined = cells.map((c) => ({
    ordersPerDay: c.ordersPerDay,
    attachRate: c.attachRate,
    cmPerOrder: c.combined.contributionPerOrderCents,
    dailyCm: c.combined.contributionCents,
  }));
  const firstPositive = combined.find((c) => c.cmPerOrder > 0) ?? null;
  const density = {};
  for (const attach of ATTACH_RATES) {
    const rows = combined.filter((c) => Math.abs(c.attachRate - attach) < 1e-9).sort((a, b) => a.ordersPerDay - b.ordersPerDay);
    const hit = rows.find((r) => r.cmPerOrder > 0);
    const last = rows[rows.length - 1];
    density[String(attach)] = {
      firstPositiveVolume: hit ? hit.ordersPerDay : null,
      coversFixedOpsAt: cfg.fixedOpsCents <= 0 ? null : last && last.cmPerOrder > 0 ? Math.ceil(cfg.fixedOpsCents / last.cmPerOrder) : null,
      dailyContributionAtMaxVolumeCents: last ? last.dailyCm : null,
    };
  }
  return { firstPositive, density };
}

export function runSim(args = {}, assumptions = loadAssumptions()) {
  const cfg = resolveConfig(args, assumptions);
  const volumes = args.ordersPerDay ? [args.ordersPerDay] : VOLUME_TIERS;
  const attaches = args.retailAttachRate != null ? [args.retailAttachRate] : ATTACH_RATES;
  const cells = [];
  for (const ordersPerDay of volumes) {
    for (const attachRate of attaches) {
      cells.push(runScenario({ ordersPerDay, attachRate, cfg, assumptions }));
    }
  }
  const pricing = [];
  const priceVolumes = args.ordersPerDay ? [args.ordersPerDay] : [50, 100];
  // Flat per-order laundry tickets around a typical 2-bag ladder charge ($13.00).
  const laundryFees = [1100, 1300, 1500];
  const retailFees = [399, 599, 799];
  if (!args.laundryFeeCents && !args.retailFeeCents) {
    for (const ordersPerDay of priceVolumes) {
      for (const laundryFeeCents of laundryFees) {
        for (const retailFeeCents of retailFees) {
          const priced = { ...cfg, laundryFeeCents, retailFeeCents, combinedRetailFeeCents: retailFeeCents };
          const cell = runScenario({ ordersPerDay, attachRate: args.retailAttachRate ?? 0.4, cfg: priced, assumptions });
          pricing.push({
            ordersPerDay,
            attachRate: args.retailAttachRate ?? 0.4,
            laundryFeeCents,
            retailFeeCents,
            combinedContributionPerOrderCents: cell.combined.contributionPerOrderCents,
            combinedDailyContributionCents: cell.combined.contributionCents,
          });
        }
      }
    }
  }
  return {
    generatedBy: "node scripts/sim/oc-route-sim.mjs",
    seed: cfg.seed,
    trials: cfg.trials,
    year: cfg.year,
    depot: cfg.depot,
    assumptions: {
      circuity: cfg.circuity,
      urbanMph: cfg.urbanMph,
      suburbanMph: cfg.suburbanMph,
      serviceMinutes: cfg.serviceMinutes,
      bagsCapacity: cfg.bagsCapacity,
      parcelsCapacity: cfg.parcelsCapacity,
      co2GramsPerMile: cfg.co2GramsPerMile,
      stripe: cfg.stripe,
      prop22: cfg.prop22[cfg.year],
      metersPerMile: cfg.metersPerMile,
      laundryFeeCents: cfg.laundryFeeCents,
      retailFeeCents: cfg.retailFeeCents,
      combinedRetailFeeCents: cfg.combinedRetailFeeCents,
      washhqCostCents: cfg.washhqCostCents,
      tipCents: cfg.tipCents,
      fixedOpsCents: cfg.fixedOpsCents,
      washCostNote: "Planning default $2.10/bag from books test fixture 0132. Hosted wash_cost_per_bag_cents is unset until the WashHQ invoice.",
      washhqNote: cfg.depot.placeholder
        ? "WashHQ coordinates are the Irvine placeholder (packages/routing/src/constants.ts). Re-run with --washhq-lat and --washhq-lng after Thomas enters the confirmed street address."
        : "WashHQ coordinates were overridden on the CLI.",
      sources: assumptions.sources,
      branchCount: assumptions.branches.length,
      formulas: {
        roadMiles: "haversine_miles(a,b) × circuity",
        driveMinutes: "road_miles / speed_mph × 60, plus 4 service minutes per customer or store stop",
        co2Grams: "miles × 400 g (EPA passenger-vehicle factor EPA-420-F-23-014)",
        co2Lbs: "co2_grams / 453.59237",
        prop22FloorCents: "ceil(1.20 × min_wage_cents × engaged_hours + mile_cents × engaged_miles)",
        stripeCents: "round(charge_cents × 290 / 10000) + 30, applied to Rapidual's laundry fee or retail delivery fee",
        contributionCents: "revenue − Stripe − WashHQ wash cost − driver payout",
        retailRevenue: "Same-Day Stores revenue is the delivery/service fee only, not pass-through retail goods",
        driverPayout: "max(on-demand scenario pay, Prop 22 floor). Scheduled route rates are unset in docs/driver-pay.md",
        milesSaved: "unbatched laundry hub-and-spoke miles + unbatched retail point-to-point miles − model miles",
      },
    },
    cells,
    pricing,
    breakEven: breakEven(cells, cfg),
  };
}

function usd(cents) {
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}
function n(value, digits = 2) {
  return Number(value).toFixed(digits);
}
function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatText(result) {
  const lines = [];
  lines.push("Rapidual OC route-density and unit-economics simulator");
  lines.push(`seed=${result.seed} trials=${result.trials} year=${result.year} circuity=${result.assumptions.circuity} speed=${result.assumptions.urbanMph}/${result.assumptions.suburbanMph} mph`);
  lines.push(result.assumptions.washhqNote);
  lines.push("");
  lines.push("orders  attach  model              miles   mi/order  stops/hr  $/order CM  driver $/hr  Prop22  miles saved");
  for (const cell of result.cells) {
    for (const [name, row] of [
      ["laundry-only", cell.laundryOnly],
      ["unbatched-retail", cell.unbatchedRetail],
      ["combined", cell.combined],
    ]) {
      lines.push(
        `${String(cell.ordersPerDay).padStart(6)}  ${pct(cell.attachRate).padStart(6)}  ${name.padEnd(18)} ${n(row.miles, 1).padStart(6)}  ${n(row.milesPerOrder).padStart(8)}  ${n(row.stopsPerHour, 2).padStart(8)}  ${usd(row.contributionPerOrderCents).padStart(10)}  ${n(row.grossDriverPayPerHour).padStart(10)}  ${row.prop22Compliant ? "yes" : "NO "}  ${pct(row.pctMilesSavedVsUnbatched).padStart(8)}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

export function formatCsv(result) {
  const header = [
    "orders_per_day", "attach_rate", "model", "miles", "miles_per_order", "stops_per_hour", "pct_miles_saved",
    "co2_grams", "co2_lbs", "engaged_hours", "engaged_miles", "driver_pay_per_hour", "driver_pay_per_hour_with_tips",
    "prop22_floor_cents", "prop22_compliant", "revenue_cents", "stripe_cents", "wash_cents", "driver_payout_cents",
    "contribution_cents", "contribution_per_order_cents",
  ];
  const rows = [header.join(",")];
  for (const cell of result.cells) {
    for (const [name, row] of [
      ["laundry_only", cell.laundryOnly],
      ["unbatched_retail", cell.unbatchedRetail],
      ["combined", cell.combined],
    ]) {
      rows.push([
        cell.ordersPerDay, cell.attachRate, name, n(row.miles, 4), n(row.milesPerOrder, 4), n(row.stopsPerHour, 4),
        n(row.pctMilesSavedVsUnbatched, 4), n(row.co2Grams, 2), n(row.co2Lbs, 4), n(row.engagedHours, 4), n(row.engagedMiles, 4),
        n(row.grossDriverPayPerHour, 4), n(row.effectiveDriverPayPerHourWithTips, 4), Math.round(row.prop22FloorCents),
        row.prop22Compliant, Math.round(row.revenueCents), Math.round(row.stripeCents), Math.round(row.washCents),
        Math.round(row.driverPayoutCents), Math.round(row.contributionCents), n(row.contributionPerOrderCents, 2),
      ].join(","));
    }
  }
  return `${rows.join("\n")}\n`;
}

function cliReproduce(result) {
  return `node scripts/sim/oc-route-sim.mjs --seed ${result.seed} --trials ${result.trials} --year ${result.year} --washhq-cost ${(result.assumptions.washhqCostCents / 100).toFixed(2)} --markdown`;
}

export function formatMarkdown(result) {
  const lines = [];
  const cmd = cliReproduce(result);
  const combinedAt = (orders, attach) => result.cells.find((c) => c.ordersPerDay === orders && Math.abs(c.attachRate - attach) < 1e-9);
  const c10 = combinedAt(10, 0.4) ?? result.cells[0];
  const c250 = combinedAt(250, 0.4) ?? result.cells[result.cells.length - 1];
  lines.push("# Orange County route density and unit economics");
  lines.push("");
  lines.push("Founder and investor planning note for Rapidual's dual last-mile model: one gig driver runs same-day retail pickups (Target, CVS, Sephora, Best Buy, Home Depot, Dick's) and laundry pickup / drop-off washed at WashHQ on the same Orange County route.");
  lines.push("");
  lines.push("Every figure below is produced by the offline simulator. Re-run the same command to reproduce it. These are made-up days on real branch coordinates, not measured Mapbox routes, and they are not customer-facing Impact numbers.");
  lines.push("");
  lines.push("```bash");
  lines.push(cmd);
  lines.push("node scripts/sim/oc-route-sim.mjs --seed " + result.seed + " --json");
  lines.push("node --test scripts/sim/oc-route-sim.test.mjs");
  lines.push("```");
  lines.push("");
  lines.push("## Executive summary");
  lines.push("");
  if (c10 && c250 && c10.combined && c250.combined) {
    lines.push(`At a 40% retail attach rate, combined multi-stop routes move from **${n(c10.combined.milesPerOrder)} miles/order** and **${usd(c10.combined.contributionPerOrderCents)} contribution/order** at 10 laundry households/day to **${n(c250.combined.milesPerOrder)} miles/order** and **${usd(c250.combined.contributionPerOrderCents)} contribution/order** at 250 households/day.`);
    lines.push("");
    lines.push(`Batching cuts **${pct(c10.combined.pctMilesSavedVsUnbatched)}** of unbatched miles at 10 households/day and **${pct(c250.combined.pctMilesSavedVsUnbatched)}** at 250 households/day (laundry dedicated hub-and-spoke plus unbatched store-to-door trips as the baseline). CO₂ saved uses the EPA passenger-vehicle factor of ${result.assumptions.co2GramsPerMile} g per vehicle mile.`);
    lines.push("");
    lines.push(`The density lever is stops per hour: combined routes run **${n(c10.combined.stopsPerHour)} stops/hour** at 10 households/day and **${n(c250.combined.stopsPerHour)} stops/hour** at 250. Driver pay is modeled at the Prop 22 floor or the published on-demand scenario, whichever is higher, because scheduled route rates are still unset.`);
    const be = result.breakEven.density["0.4"];
    if (be) {
      lines.push("");
      lines.push(`At the default fees, combined contribution per order first turns positive at **${be.firstPositiveVolume ?? "no volume in this sweep"}** households/day. Unbatched retail stays deeply negative because a $5.99 delivery fee cannot cover a dedicated hub trip under Prop 22.`);
    }
  }
  lines.push("");
  lines.push("Key levers:");
  lines.push("");
  lines.push("- **Orders per day.** Miles per order fall as more doors share a window and a driver.");
  lines.push("- **Retail attach rate.** Each attached store order adds a pickup and a drop-off that can ride the laundry route.");
  lines.push("- **Delivery fee.** Rapidual keeps the Same-Day Stores delivery fee ($5.99 alone, $3.99 when bundled with laundry unless `--retail-fee` is set). Retail goods are pass-through.");
  lines.push("- **WashHQ cost and street address.** Wash cost defaults to a labeled planning fixture. Depot miles stay on the Irvine placeholder until Thomas confirms the street address.");
  lines.push("");
  lines.push("## How to read the three models");
  lines.push("");
  lines.push("1. **Laundry-only routes.** WashHQ hub-and-spoke pickups and returns, batched inside the 8 AM, 11 AM, and 2 PM windows.");
  lines.push("2. **Unbatched Same-Day Retail.** Each store order is its own point-to-point trip: WashHQ → branch → door → WashHQ. DoorDash / Instacart style, no batching.");
  lines.push("3. **Rapidual combined multi-stop routes.** One driver batches laundry pickups / drop-offs and Same-Day Stores pickups / deliveries in the same OC windows.");
  lines.push("");
  lines.push("`orders/day` is laundry households. Attach rate is the share of those households that also place a Same-Day Stores order.");
  lines.push("");
  lines.push("## Route efficiency and sustainability");
  lines.push("");
  lines.push("| Orders/day | Attach | Model | Miles | Miles/order | Stops/hour | Miles saved vs unbatched | CO₂ g | CO₂ lb | CO₂ saved g | CO₂ saved lb |");
  lines.push("| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const cell of result.cells) {
    for (const [label, row] of [
      ["Laundry-only", cell.laundryOnly],
      ["Unbatched retail", cell.unbatchedRetail],
      ["Combined", cell.combined],
    ]) {
      const saved = label === "Unbatched retail" ? "baseline" : pct(row.pctMilesSavedVsUnbatched);
      lines.push(`| ${cell.ordersPerDay} | ${pct(cell.attachRate)} | ${label} | ${n(row.miles, 1)} | ${n(row.milesPerOrder)} | ${n(row.stopsPerHour)} | ${saved} | ${n(row.co2Grams, 0)} | ${n(row.co2Lbs, 2)} | ${n(row.co2SavedGrams, 0)} | ${n(row.co2SavedLbs, 2)} |`);
    }
  }
  lines.push("");
  lines.push("## Driver economics and Prop 22");
  lines.push("");
  const rates = result.assumptions.prop22;
  lines.push(`Prop 22 floor = ceil(120% of California minimum wage × engaged hours + the year's mileage stipend). ${result.year}: $${(rates.minWageCents / 100).toFixed(2)} minimum wage and $${(rates.mileCents / 100).toFixed(2)} per engaged mile, read from \`packages/routing/src/constants.ts\`. Tips are excluded from the floor and paid entirely to the driver. Scheduled route rates are unset, so driver payout is the higher of the published on-demand scenario and this floor.`);
  lines.push("");
  lines.push("| Orders/day | Attach | Model | Engaged hours | Engaged miles | Driver $/hr | Prop 22 floor | Floor met | $/hr with tips |");
  lines.push("| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | ---: |");
  for (const cell of result.cells) {
    for (const [label, row] of [
      ["Laundry-only", cell.laundryOnly],
      ["Unbatched retail", cell.unbatchedRetail],
      ["Combined", cell.combined],
    ]) {
      lines.push(`| ${cell.ordersPerDay} | ${pct(cell.attachRate)} | ${label} | ${n(row.engagedHours)} | ${n(row.engagedMiles, 1)} | ${usd(Math.round(row.grossDriverPayPerHour * 100))} | ${usd(Math.round(row.prop22FloorCents))} | ${row.prop22Compliant ? "yes" : "no"} | ${usd(Math.round(row.effectiveDriverPayPerHourWithTips * 100))} |`);
    }
  }
  lines.push("");
  lines.push("## Contribution margin");
  lines.push("");
  lines.push("Contribution = Rapidual revenue − Stripe (2.9% + 30¢ on Rapidual's fee) − WashHQ wash cost − driver payout. Same-Day Stores revenue is the delivery fee only.");
  lines.push("");
  lines.push("| Orders/day | Attach | Model | Revenue | Stripe | WashHQ | Driver payout | Contribution | CM / order |");
  lines.push("| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const cell of result.cells) {
    for (const [label, row] of [
      ["Laundry-only", cell.laundryOnly],
      ["Unbatched retail", cell.unbatchedRetail],
      ["Combined", cell.combined],
    ]) {
      lines.push(`| ${cell.ordersPerDay} | ${pct(cell.attachRate)} | ${label} | ${usd(Math.round(row.revenueCents))} | ${usd(Math.round(row.stripeCents))} | ${usd(Math.round(row.washCents))} | ${usd(Math.round(row.driverPayoutCents))} | ${usd(Math.round(row.contributionCents))} | ${usd(Math.round(row.contributionPerOrderCents))} |`);
    }
  }
  lines.push("");
  lines.push("## Break-even density");
  lines.push("");
  lines.push(`Fixed ops default to ${usd(result.assumptions.fixedOpsCents)}/day because the hosted fixed-ops figure is unset. Re-run with \`--fixed-ops-per-day\` once Thomas sets it. Positive contribution is the first volume tier whose combined CM/order is above zero.`);
  lines.push("");
  lines.push("| Attach | First volume with CM/order > 0 | Orders/day to cover fixed ops | Daily CM at 250 orders |");
  lines.push("| ---: | ---: | ---: | ---: |");
  for (const attach of ATTACH_RATES) {
    const row = result.breakEven.density[String(attach)];
    if (!row) continue;
    lines.push(`| ${pct(attach)} | ${row.firstPositiveVolume ?? "none in sweep"} | ${row.coversFixedOpsAt ?? "fixed ops unset"} | ${row.dailyContributionAtMaxVolumeCents == null ? "n/a" : usd(Math.round(row.dailyContributionAtMaxVolumeCents))} |`);
  }
  lines.push("");
  if (result.pricing.length) {
    lines.push("## Delivery pricing and attach-rate sensitivity");
    lines.push("");
    lines.push("Combined-route contribution per order at a 40% attach rate, sweeping a flat laundry fee per order (this overrides the bag ladder) and the retail delivery fee. Default sweep revenue still uses the bag ladder. Reproduce with the same seed; this matrix is included in `--json`.");
    lines.push("");
    lines.push("| Orders/day | Laundry fee | Retail fee | Combined CM / order | Daily contribution |");
    lines.push("| ---: | ---: | ---: | ---: | ---: |");
    for (const row of result.pricing) {
      lines.push(`| ${row.ordersPerDay} | ${usd(row.laundryFeeCents)} | ${usd(row.retailFeeCents)} | ${usd(Math.round(row.combinedContributionPerOrderCents))} | ${usd(Math.round(row.combinedDailyContributionCents))} |`);
    }
    lines.push("");
    lines.push("Attach-rate sensitivity at the default fees is the main sweep above (20%, 40%, 60%).");
    lines.push("");
  }
  lines.push("## Assumptions, formulas, and sources");
  lines.push("");
  lines.push("| Item | Value | Source |");
  lines.push("| --- | --- | --- |");
  lines.push(`| Launch branches | ${result.assumptions.branchCount} Target / CVS / Sephora / Best Buy / Home Depot / Dick's points | \`docs/same-day/branches.csv\` |`);
  lines.push("| Demand cities | Newport Beach, Huntington Beach, Irvine, Costa Mesa, Tustin (plus Corona del Mar and Newport Coast ZIP centroids already in the pilot fixtures) | `packages/routing/src/fixtures/ocPilot.ts`; Tustin 92780 / 92782 are planning centroids because Tustin is not in the 21 booking ZIPs |");
  lines.push(`| WashHQ depot | ${result.depot.lat}, ${result.depot.lng}${result.depot.placeholder ? " (placeholder)" : ""} | \`WASHHQ_PLACEHOLDER\` in \`packages/routing/src/constants.ts\`. ${result.assumptions.washhqNote} |`);
  lines.push(`| Road miles | haversine × ${result.assumptions.circuity} | \`ROAD_FACTOR\` |`);
  lines.push(`| Speed | urban ${result.assumptions.urbanMph} mph, suburban ${result.assumptions.suburbanMph} mph | repo fallback \`FALLBACK_SPEED_MPH\` is 18; override with \`--urban-mph\` / \`--suburban-mph\` |`);
  lines.push(`| Stop time | ${result.assumptions.serviceMinutes} minutes | \`DEFAULT_SERVICE_MINUTES\` |`);
  lines.push("| Windows | 8 AM, 11 AM, 2 PM | `pickup_windows` in migration 0007 (8–11, 11–2, 2–5) |");
  lines.push(`| Capacity | ${result.assumptions.bagsCapacity} bags, ${result.assumptions.parcelsCapacity} parcels | routing defaults |`);
  lines.push(`| CO₂ | ${result.assumptions.co2GramsPerMile} g / vehicle mile; lb = g / 453.59237 | EPA-420-F-23-014 |`);
  lines.push("| Laundry price | 1 bag $7.00, then −$0.50 per extra bag, floor $5.00, unless `--laundry-fee` | `packages/utils/src/ladder.ts` |");
  lines.push(`| Retail fee | ${usd(result.assumptions.retailFeeCents)} unbatched, ${usd(result.assumptions.combinedRetailFeeCents)} combined bundle | \`docs/same-day-stores.md\` |`);
  lines.push(`| Wash cost | ${usd(result.assumptions.washhqCostCents)} / bag | ${result.assumptions.washCostNote} Override with \`--washhq-cost\`. |`);
  lines.push("| Stripe | 2.9% + 30¢ on Rapidual's fee | `STRIPE_FEE_BPS` / `STRIPE_FEE_FIXED_CENTS` |");
  lines.push("| Driver payout | max(on-demand $2.50 + $0.35/min + $0.40/mile with $8 min, Prop 22 floor) | on-demand formula in routing constants; scheduled rates unset |");
  lines.push(`| Prop 22 year | ${result.year} | DIR minimum wage and State Treasurer mile rate, as stored in routing constants |`);
  lines.push("| Tips | excluded from Prop 22; 100% to the driver | `docs/driver-pay.md` |");
  lines.push("");
  lines.push("Formulas:");
  lines.push("");
  for (const [name, formula] of Object.entries(result.assumptions.formulas)) {
    lines.push(`- **${name}:** ${formula}`);
  }
  lines.push("");
  lines.push("Re-run after WashHQ's street address is confirmed:");
  lines.push("");
  lines.push("```bash");
  lines.push("node scripts/sim/oc-route-sim.mjs --washhq-lat LAT --washhq-lng LNG --markdown");
  lines.push("```");
  lines.push("");
  lines.push("This simulator does not write to the app, the database, or a customer receipt. Customer Impact miles and CO₂ stay unpublished until WashHQ's real address is set and a route is measured.");
  lines.push("");
  return lines.join("\n");
}

function isMain() {
  return process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(usage());
    process.exit(0);
  }
  const result = runSim(args);
  if (args.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (args.markdown) process.stdout.write(formatMarkdown(result));
  else if (args.csv) process.stdout.write(formatCsv(result));
  else process.stdout.write(formatText(result));
}
