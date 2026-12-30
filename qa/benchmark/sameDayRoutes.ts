/**
 * Same-Day Stores, four ways to drive the same made-up orders, across Orange County.
 *
 *   apart     The laundry route as it is, and a second driver who does the store orders one after
 *             another, each from the branch nearest the door.
 *   nearest   One driver. The store run goes in right before that customer's laundry stop, from the
 *             branch nearest the door.
 *   sorted    One driver, the nearest branch, and Routing puts the day in order. The difference between this
 *             and rapidual is what choosing the branch is worth.
 *   rapidual  One driver. `pickBranches` tries every branch in the day's real route and takes the one
 *             that adds the least driving, then Routing puts the whole day in order.
 *
 * Every order here is invented. Nothing in this file is read by the app, the database, or a customer.
 * It uses Routing exactly as it is and changes none of it. Same seed, same answer.
 *
 *   pnpm benchmark:same-day            the tables
 *   pnpm benchmark:same-day FILE.json  the tables, and every number in a file
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  co2Kg, DEFAULT_BAGS, DEFAULT_PARCELS, DEFAULT_SERVICE_MINUTES, DEFAULT_SHIFT_START_MIN, DRIVER_CENTS_PER_MILE, DRIVER_CENTS_PER_MINUTE, DRIVER_TRIP_BASE_CENTS, DRIVER_TRIP_MIN_CENTS,
  FALLBACK_SPEED_MPH, metersToMiles, milesBetween, naivePlan, optimizeRoute, prop22FloorCents, ROAD_FACTOR, SCHEDULED_SHIFT_END_MIN, WASHHQ_PLACEHOLDER, type RoutePlan, type RoutingStop,
} from "../../packages/routing/src/index.ts";
import { readBranches } from "../../packages/shared/src/retailCsv.ts";
import { pickBranches, routesFor, type Branch, type Point } from "../../supabase/functions/_shared/pickBranch.ts";

/** The middle of each ZIP, from the `zipcodes` 1.3.0 package. Homes scatter around these, and a branch with no surveyed point sits on one. */
const ZIP: Record<string, readonly [number, number]> = {
  "92602": [33.7484, -117.7455], "92603": [33.6245, -117.7952], "92604": [33.6903, -117.7899], "92606": [33.6998, -117.8169], "92612": [33.6615, -117.8217], "92614": [33.6841, -117.8275], "92617": [33.643, -117.8419], "92618": [33.6852, -117.7346], "92620": [33.709, -117.759],
  "92625": [33.5994, -117.8659], "92626": [33.6791, -117.9055], "92627": [33.649, -117.9178], "92646": [33.6649, -117.9642], "92647": [33.7268, -118.0069], "92648": [33.6767, -118.0212], "92651": [33.5451, -117.7761], "92660": [33.638, -117.8732], "92661": [33.6023, -117.9019], "92662": [33.6012, -117.8911], "92663": [33.6266, -117.9305],
  "92704": [33.7198, -117.9141], "92782": [33.7361, -117.8008], "92807": [33.8512, -117.7884], "92808": [33.8477, -117.738],
};
export const PLACES: Record<string, { zips: readonly string[]; /** In today's 21 ZIPs. */ served: boolean }> = {
  "Newport Beach": { zips: ["92660", "92661", "92662", "92663"], served: true }, "Corona del Mar": { zips: ["92625"], served: true },
  Irvine: { zips: ["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620"], served: true }, "Costa Mesa": { zips: ["92626", "92627"], served: true },
  "Laguna Beach": { zips: ["92651"], served: false }, "Anaheim Hills": { zips: ["92807", "92808"], served: false },
};
const CHAINS = ["target", "cvs", "sephora", "best_buy", "home_depot", "dicks"] as const;
const HOME_MILES = 0.8, DATE = "2026-12-30", STOPS_EACH = 20;
const DEPOT: Point = { ...WASHHQ_PLACEHOLDER };
const vehicle = { bags: DEFAULT_BAGS, parcels: DEFAULT_PARCELS, shiftStartMin: DEFAULT_SHIFT_START_MIN, shiftEndMin: SCHEDULED_SHIFT_END_MIN };
const RATES = { year: 2026, minWageCents: 1690, mileCents: 37, wageNumerator: 120, wageDenominator: 100, source: "migration 0113" };

export function launchBranches(): { branches: Branch[]; surveyed: number } {
  const { rows } = readBranches(readFileSync(new URL("../../docs/same-day/branches.csv", import.meta.url), "utf8"), [...CHAINS, "walmart", "costco", "kohls", "nordstrom", "nordstrom_rack", "macys", "ulta", "lowes", "harbor_freight", "apple", "rei", "bass_pro", "big_five", "walgreens"]);
  const mine = rows.filter((r) => (CHAINS as readonly string[]).includes(r.chain));
  return { branches: mine.map((r, i) => ({ chainId: r.chain, storeId: `b${i}`, lat: r.lat ?? ZIP[r.zip]![0], lng: r.lng ?? ZIP[r.zip]![1] })), surveyed: mine.filter((r) => r.lat !== null).length };
}

/** mulberry32: small, and the same on every machine. */
function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export interface Order { id: string; door: Point; pickup: boolean; bags: number; chains: string[]; /** When the store has it ready, in minutes from midnight. Null means before the driver leaves. */ ready: number | null }
/** One laundry stop each, a pickup or a return. `attach` of them also want something from a store, and one in five of those from two. */
export function makeDay(count: number, places: readonly string[], seed: number, attach = 0.4, asTheyCome = false): Order[] {
  const roll = dice(seed * 1000 + count);
  const wants = Math.round(count * attach);
  return Array.from({ length: count }, (_, i) => {
    // Places take turns, so a day is spread the same way whatever its size.
    const zips = PLACES[places[i % places.length]!]!.zips, [lat, lng] = ZIP[zips[Math.floor(roll() * zips.length)]!]!;
    const far = HOME_MILES * Math.sqrt(roll()), turn = roll() * 2 * Math.PI;
    const first = CHAINS[Math.floor(roll() * CHAINS.length)]!, second = CHAINS[Math.floor(roll() * CHAINS.length)]!, two = roll() < 0.2 && second !== first;
    // Which ones want a store is spread through the day, not the first few.
    const wanted = Math.floor(((i + 1) * wants) / count) > Math.floor((i * wants) / count);
    return { id: `o${i}`, door: { lat: lat + (far * Math.cos(turn)) / 69, lng: lng + (far * Math.sin(turn)) / 57.4 }, pickup: i % 2 === 0, bags: 1 + Math.floor(roll() * 3), chains: wanted ? (two ? [first, second] : [first]) : [],
      // Ordered any time from 8 AM to 1 PM, and 90 minutes to buy it and have it ready.
      ready: asTheyCome && wanted ? 480 + Math.floor(roll() * 300) + 90 : null };
  });
}

/** One driver for about every 20 stops, by which way the door is from WashHQ. The same split for all three ways. */
export function split(orders: readonly Order[]): Order[][] {
  const cars = Math.max(1, Math.ceil(orders.length / STOPS_EACH)), angle = (o: Order) => Math.atan2(o.door.lat - DEPOT.lat, o.door.lng - DEPOT.lng);
  const sorted = [...orders].sort((a, b) => angle(a) - angle(b) || a.id.localeCompare(b.id)), each = Math.ceil(orders.length / cars);
  return Array.from({ length: cars }, (_, i) => sorted.slice(i * each, (i + 1) * each)).filter((c) => c.length > 0);
}

const laundry = (o: Order): RoutingStop => ({ id: `${o.id}-l`, kind: o.pickup ? "laundry_pickup" : "laundry_return", lat: o.door.lat, lng: o.door.lng, units: o.bags, orderId: o.id });
const storeStops = (o: Order, from: readonly Branch[]): RoutingStop[] => [
  ...from.map((b) => ({ id: `${o.id}-${b.storeId}`, kind: "retail_store_pickup" as const, lat: b.lat, lng: b.lng, units: 1, shopOrderId: o.id, storeId: b.storeId, windowStartMin: o.ready })),
  { id: `${o.id}-d`, kind: "retail_dropoff", lat: o.door.lat, lng: o.door.lng, units: from.length, shopOrderId: o.id },
];
const nearest = (branches: readonly Branch[], chain: string, door: Point): Branch => branches.filter((b) => b.chainId === chain).reduce((best, b) => (milesBetween(b, door) < milesBetween(best, door) ? b : best));
const inOrder = (stops: RoutingStop[]): RoutePlan => naivePlan({ depot: DEPOT, vehicle, serviceDate: DATE, stops: stops.map((s, seq) => ({ ...s, seq })) });
const best = (stops: RoutingStop[]): RoutePlan => optimizeRoute({ depot: DEPOT, vehicle, serviceDate: DATE, stops });

interface Tally { miles: number; empty: number; minutes: number; stops: number; problems: number }
const zero = (): Tally => ({ miles: 0, empty: 0, minutes: 0, stops: 0, problems: 0 });
/** Miles driven with nothing in the car: no bags and no store orders. */
function tally(into: Tally, plan: RoutePlan, stops: readonly RoutingStop[]): void {
  if (stops.length === 0) return;
  // Returns are on board from the start. Everything else gets on where it's picked up.
  let bags = stops.filter((s) => s.kind === "laundry_return").reduce((n, s) => n + s.units, 0), parcels = 0;
  const by = new Map(stops.map((s) => [s.id, s]));
  for (const p of plan.sequence) {
    if (bags + parcels === 0) into.empty += metersToMiles(p.legMeters);
    const s = by.get(p.id);
    if (s?.kind === "laundry_pickup") bags += s.units; else if (s?.kind === "laundry_return") bags -= s.units; else if (s?.kind === "retail_store_pickup") parcels += s.units; else if (s?.kind === "retail_dropoff") parcels -= s.units;
  }
  into.miles += metersToMiles(plan.distanceMeters);
  into.minutes += plan.durationSeconds / 60;
  into.stops += stops.length;
  // Over the shift or over what the car holds.
  into.problems += plan.violations.length;
}

export interface Way { miles: number; storeMiles: number; perStoreStop: number; empty: number; emptyCut: number; stopsPerMile: number; hours: number; floorPerHour: number; floorPerMile: number; tripPerHour: number; tripPerMile: number; co2Kg: number; co2CutKg: number; problems: number }
export interface Result { orders: number; storeOrders: number; storeStops: number; drivers: number; laundryMiles: number; apart: Way; nearest: Way; sorted: Way; rapidual: Way }

/** What the on-demand formula would pay for one order driven on its own, however it really rides. */
const tripCents = (miles: number, stops: number) => Math.max(DRIVER_TRIP_MIN_CENTS, DRIVER_TRIP_BASE_CENTS + DRIVER_CENTS_PER_MILE * miles + DRIVER_CENTS_PER_MINUTE * ((miles / FALLBACK_SPEED_MPH) * 60 + stops * DEFAULT_SERVICE_MINUTES));
const road = (a: Point, b: Point) => milesBetween(a, b) * ROAD_FACTOR;

export function runDay(orders: readonly Order[], branches: readonly Branch[]): Result {
  const base = zero(), runs = zero(), near = zero(), sorted = zero(), ours = zero();
  let trips = 0;
  for (const car of split(orders)) {
    const mine = car.map(laundry), plan = best(mine), wanting = car.filter((o) => o.chains.length > 0);
    tally(base, plan, mine);

    // Apart: a second driver, one order after another in the order they came in.
    const second = [...wanting].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).flatMap((o) => storeStops(o, o.chains.map((c) => nearest(branches, c, o.door))));
    tally(runs, inOrder(second), second);

    // Nearest: the laundry route as it was, with each store run right before its own door.
    const before = plan.sequence.flatMap((p) => { const o = car.find((x) => `${x.id}-l` === p.id); return o ? [...(o.chains.length > 0 ? storeStops(o, o.chains.map((c) => nearest(branches, c, o.door))) : []), laundry(o)] : []; });
    tally(near, inOrder(before), before);
    tally(sorted, best(before), before);

    // Ours: each order picks its branches against the day as it stands, the way same-day-checkout does.
    let day = mine;
    for (const o of wanting) {
      const picked = pickBranches(o.chains, branches, o.door, routesFor(day.map((stop) => ({ driverId: "driver", stop })), DEPOT, DATE));
      if (!picked) throw new Error(`No branch for ${o.id}`);
      day = [...day, ...storeStops(o, o.chains.map((c) => branches.find((b) => b.storeId === picked.branches[c])!))];
    }
    tally(ours, best(day), day);

    for (const o of car) {
      trips += tripCents(road(DEPOT, o.door), 1);
      if (o.chains.length > 0) { const at = o.chains.map((c) => nearest(branches, c, o.door)); trips += tripCents(at.reduce((n, b, i) => n + road(b, at[i + 1] ?? o.door), 0), at.length + 1); }
    }
  }
  const storeStopCount = orders.reduce((n, o) => n + o.chains.length, 0), apart: Tally = { miles: base.miles + runs.miles, empty: base.empty + runs.empty, minutes: base.minutes + runs.minutes, stops: base.stops + runs.stops, problems: base.problems + runs.problems };
  const way = (t: Tally): Way => {
    const hours = t.minutes / 60, floor = prop22FloorCents(t.minutes * 60, t.miles * 1609.344, RATES) / 100;
    return { miles: t.miles, storeMiles: t.miles - base.miles, perStoreStop: storeStopCount ? (t.miles - base.miles) / storeStopCount : 0, empty: t.empty, emptyCut: apart.empty - t.empty, stopsPerMile: t.stops / t.miles, hours, floorPerHour: floor / hours, floorPerMile: floor / t.miles, tripPerHour: trips / 100 / hours, tripPerMile: trips / 100 / t.miles, co2Kg: co2Kg(t.miles), co2CutKg: co2Kg(apart.miles) - co2Kg(t.miles), problems: t.problems };
  };
  return { orders: orders.length, storeOrders: orders.filter((o) => o.chains.length > 0).length, storeStops: storeStopCount, drivers: split(orders).length, laundryMiles: base.miles, apart: way(apart), nearest: way(near), sorted: way(sorted), rapidual: way(ours) };
}

/** The middle of several made-up days, so one lucky one doesn't decide it. */
export function average(results: readonly Result[]): Result {
  const mean = <T extends object>(all: readonly T[]): T => Object.fromEntries(Object.keys(all[0]!).map((k) => { const vs = all.map((r) => (r as Record<string, unknown>)[k]); return [k, typeof vs[0] === "number" ? (vs as number[]).reduce((a, b) => a + b, 0) / vs.length : mean(vs as object[])]; })) as T;
  return mean(results);
}
export const SEEDS = 8;
export const days = (count: number, places: readonly string[], attach?: number, seeds = SEEDS, asTheyCome = false) => { const { branches } = launchBranches(); return Array.from({ length: seeds }, (_, s) => runDay(makeDay(count, places, s + 1, attach, asTheyCome), branches)); };

function main(): void {
  const all = Object.keys(PLACES), served = all.filter((p) => PLACES[p]!.served), { branches, surveyed } = launchBranches();
  const sizes = [10, 20, 30, 40, 50], out = {
    all: sizes.map((n) => days(n, all)), served: sizes.map((n) => days(n, served)), places: all.map((p) => ({ place: p, days: days(20, [p]) })), attach: [0.2, 0.4, 0.6, 0.8].map((a) => ({ attach: a, days: days(30, served, a) })), live: sizes.map((n) => days(n, served, 0.4, SEEDS, true)),
  };
  if (process.argv[2]) writeFileSync(process.argv[2], `${JSON.stringify({ made_up: true, matrix: "straight line × 1.3 at 18 mph", all: out.all.map(average), served: out.served.map(average), places: out.places.map((p) => ({ place: p.place, ...average(p.days) })), live: out.live.map(average), attach: out.attach.map((a) => ({ attach: a.attach, ...average(a.days) })) }, null, 2)}\n`);
  const f = (n: number, d = 1) => n.toFixed(d), usd = (n: number) => `$${n.toFixed(2)}`, cut = (a: number, b: number) => `${Math.round((1 - b / a) * 100)}%`;
  const table = (title: string, first: string, rows: [string, Result[]][]) => {
    console.log(`\n### ${title}\n\n| ${first} | Miles: apart | Nearest branch | Nearest, put in order | Rapidual | Fewer than apart | Fewer than nearest | Added per store stop: apart | Nearest | Rapidual |\n|---|---|---|---|---|---|---|---|---|---|`);
    for (const [name, ds] of rows) { const r = average(ds); console.log(`| ${name} | ${f(r.apart.miles)} | ${f(r.nearest.miles)} | ${f(r.sorted.miles)} | **${f(r.rapidual.miles)}** | ${cut(r.apart.miles, r.rapidual.miles)} | ${cut(r.nearest.miles, r.rapidual.miles)} | ${f(r.apart.perStoreStop)} | ${f(r.nearest.perStoreStop)} | **${f(r.rapidual.perStoreStop)}** |`); }
  };
  const detail = (title: string, rows: [string, Result[]][]) => {
    console.log(`\n### ${title}\n\n| | | Empty miles | Empty miles cut | Stops a mile | Hours | Legal floor, hour | Legal floor, mile | Trip pay, hour | Trip pay, mile | CO₂ kg | CO₂ avoided kg |\n|---|---|---|---|---|---|---|---|---|---|---|---|`);
    for (const [name, ds] of rows) { const r = average(ds); for (const [w, label] of [["apart", "Apart"], ["nearest", "Nearest"], ["sorted", "Nearest, put in order"], ["rapidual", "**Rapidual**"]] as const) { const x = r[w]; console.log(`| ${w === "apart" ? name : ""} | ${label} | ${f(x.empty)} | ${f(x.emptyCut)} | ${f(x.stopsPerMile, 2)} | ${f(x.hours)} | ${usd(x.floorPerHour)} | ${usd(x.floorPerMile)} | ${usd(x.tripPerHour)} | ${usd(x.tripPerMile)} | ${f(x.co2Kg)} | ${f(x.co2CutKg)} |`); } }
  };
  console.log(`Made-up days, ${SEEDS} for each row, averaged. ${branches.length} real branches, ${surveyed === branches.length ? "each at its own spot" : `${surveyed} at a surveyed point and the rest at the middle of their ZIP`}. Roads are a straight line × ${ROAD_FACTOR} at ${FALLBACK_SPEED_MPH} mph, from the WashHQ placeholder.`);
  table("All six areas", "Orders", sizes.map((n, i) => [String(n), out.all[i]!]));
  table("Today's service area only", "Orders", sizes.map((n, i) => [String(n), out.served[i]!]));
  table("Today's area, when store orders come in through the morning", "Orders", sizes.map((n, i) => [String(n), out.live[i]!]));
  detail("All six areas, in full", sizes.map((n, i) => [`${n} orders`, out.all[i]!]));
  table("One area at a time, 20 orders", "Area", out.places.map((p) => [`${p.place}${PLACES[p.place]!.served ? "" : " (not served yet)"}`, p.days]));
  table("How many also want a store, 30 orders in today's area", "Share", out.attach.map((a) => [`${Math.round(a.attach * 100)}%`, a.days]));
  const every = [...out.all, ...out.served, ...out.places.map((p) => p.days), ...out.attach.map((a) => a.days), ...out.live].flat(), lost = every.filter((r) => r.rapidual.miles > r.nearest.miles + 1e-6).length, over = (w: "apart" | "nearest" | "sorted" | "rapidual") => every.filter((r) => r[w].problems > 0).length;
  console.log(`\n${every.length} days in all. Rapidual drove more than nearest on ${lost}, more than nearest put in order on ${every.filter((r) => r.rapidual.miles > r.sorted.miles + 1e-6).length}, and more than apart on ${every.filter((r) => r.rapidual.miles > r.apart.miles + 1e-6).length}. Days with a car over its shift or its space: apart ${over("apart")}, nearest ${over("nearest")}, nearest put in order ${over("sorted")}, Rapidual ${over("rapidual")}.`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
