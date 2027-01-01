import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contributionCents,
  haversineMiles,
  loadAssumptions,
  loadLaunchBranches,
  makeDay,
  parseArgs,
  prop22FloorCents,
  runSim,
  simulateCombined,
  simulateDay,
  simulateLaundryOnly,
  simulateLaundryUnbatched,
  simulateRetailUnbatched,
  stripeCardFeeCents,
} from "./oc-route-sim.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SIM = resolve(HERE, "oc-route-sim.mjs");

function cfgFrom(assumptions, extra = {}) {
  return {
    ...assumptions,
    circuity: assumptions.circuity,
    urbanMph: assumptions.fallbackSpeedMph,
    suburbanMph: assumptions.fallbackSpeedMph,
    laundryFeeCents: null,
    retailFeeCents: assumptions.retailDeliveryCents,
    combinedRetailFeeCents: assumptions.retailBundleCents,
    washhqCostCents: assumptions.defaultWashCostCents,
    tipCents: 0,
    year: 2026,
    depot: { ...assumptions.washhq, city: "Irvine" },
    ...extra,
  };
}

describe("oc-route-sim", () => {
  const assumptions = loadAssumptions();
  const cfg = cfgFrom(assumptions);

  it("loads the six launch retailers from the real OC branch file", () => {
    const branches = loadLaunchBranches();
    assert.ok(branches.length >= 30, `expected launch branches, got ${branches.length}`);
    for (const chain of ["target", "cvs", "sephora", "best_buy", "home_depot", "dicks"]) {
      assert.ok(branches.some((b) => b.chain === chain), `missing ${chain}`);
    }
    assert.ok(branches.some((b) => b.city === "Newport Beach"));
    assert.ok(branches.some((b) => b.city === "Huntington Beach"));
    assert.ok(branches.some((b) => b.city === "Irvine"));
    assert.ok(branches.some((b) => b.city === "Costa Mesa"));
    assert.ok(branches.some((b) => b.city === "Tustin"));
  });

  it("reads WashHQ placeholder coordinates and routing defaults from the repo", () => {
    assert.equal(assumptions.washhq.lat, 33.6846);
    assert.equal(assumptions.washhq.lng, -117.851);
    assert.equal(assumptions.circuity, 1.3);
    assert.equal(assumptions.fallbackSpeedMph, 18);
    assert.equal(assumptions.co2GramsPerMile, 400);
    assert.equal(assumptions.stripe.bps, 290);
    assert.equal(assumptions.stripe.fixedCents, 30);
    assert.equal(assumptions.retailDeliveryCents, 599);
    assert.equal(assumptions.retailBundleCents, 399);
  });

  it("parses CLI flags", () => {
    const args = parseArgs([
      "--seed", "7",
      "--orders-per-day", "25",
      "--retail-attach-rate", "0.4",
      "--laundry-fee", "7.00",
      "--retail-fee", "5.99",
      "--washhq-cost", "2.10",
      "--washhq-lat", "33.7",
      "--washhq-lng", "-117.8",
      "--json",
      "--markdown",
    ]);
    assert.equal(args.seed, 7);
    assert.equal(args.ordersPerDay, 25);
    assert.equal(args.retailAttachRate, 0.4);
    assert.equal(args.laundryFeeCents, 700);
    assert.equal(args.retailFeeCents, 599);
    assert.equal(args.washhqCostCents, 210);
    assert.equal(args.washhqLat, 33.7);
    assert.equal(args.washhqLng, -117.8);
    assert.equal(args.json, true);
    assert.equal(args.markdown, true);
    assert.equal(args.sweep, false);
    assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
  });

  it("is deterministic for the same seed", () => {
    const a = runSim({ seed: 99, ordersPerDay: 10, retailAttachRate: 0.4, trials: 2 }, assumptions);
    const b = runSim({ seed: 99, ordersPerDay: 10, retailAttachRate: 0.4, trials: 2 }, assumptions);
    assert.deepEqual(a.cells, b.cells);
    const c = runSim({ seed: 100, ordersPerDay: 10, retailAttachRate: 0.4, trials: 2 }, assumptions);
    assert.notEqual(a.cells[0].combined.miles, c.cells[0].combined.miles);
  });

  it("keeps batched miles at or below unbatched miles", () => {
    for (const seed of [1, 2, 3, 11, 42]) {
      const orders = makeDay({
        ordersPerDay: 25,
        attachRate: 0.4,
        seed,
        zipPoints: assumptions.zipPoints,
        branches: assumptions.branches,
        depot: cfg.depot,
        circuity: cfg.circuity,
        homeScatterMiles: assumptions.homeScatterMiles,
      });
      const laundryUnbatched = simulateLaundryUnbatched(orders, cfg.depot, cfg);
      const laundryBatched = simulateLaundryOnly(orders, cfg.depot, cfg);
      const retailUnbatched = simulateRetailUnbatched(orders, cfg.depot, cfg);
      const combined = simulateCombined(orders, cfg.depot, cfg);
      assert.ok(laundryBatched.miles <= laundryUnbatched.miles + 1e-6, `laundry batching ${laundryBatched.miles} > ${laundryUnbatched.miles}`);
      assert.ok(
        combined.miles <= laundryUnbatched.miles + retailUnbatched.miles + 1e-6,
        `combined ${combined.miles} > unbatched ${laundryUnbatched.miles + retailUnbatched.miles}`,
      );
      const day = simulateDay(orders, cfg.depot, cfg);
      assert.ok(day.combined.miles <= day.unbatchedWorkMiles + 1e-6);
    }
  });

  it("matches Prop 22 floor math for a known engaged day", () => {
    const rates = assumptions.prop22[2026];
    const tenHours = 10 * 3600;
    const zeroMiles = prop22FloorCents(tenHours, 0, rates, assumptions.metersPerMile);
    assert.equal(zeroMiles, Math.ceil(1.2 * 1690 * 10));
    const meters = 100 * assumptions.metersPerMile;
    const withMiles = prop22FloorCents(tenHours, meters, rates, assumptions.metersPerMile);
    assert.equal(withMiles, Math.ceil(1.2 * 1690 * 10 + 37 * 100));
    assert.equal(prop22FloorCents(-10, -5, rates, assumptions.metersPerMile), 0);
    const rates2027 = assumptions.prop22[2027];
    assert.equal(
      prop22FloorCents(tenHours, meters, rates2027, assumptions.metersPerMile),
      Math.ceil(1.2 * 1740 * 10 + 38 * 100),
    );
  });

  it("keeps the contribution-margin identity", () => {
    const orders = makeDay({
      ordersPerDay: 10,
      attachRate: 0.4,
      seed: 5,
      zipPoints: assumptions.zipPoints,
      branches: assumptions.branches,
      depot: cfg.depot,
      circuity: cfg.circuity,
      homeScatterMiles: assumptions.homeScatterMiles,
    });
    const day = simulateDay(orders, cfg.depot, cfg);
    for (const row of [day.laundryOnly, day.unbatchedRetail, day.combined]) {
      const identity = contributionCents({
        revenueCents: row.revenueCents,
        stripeCents: row.stripeCents,
        washCents: row.washCents,
        driverCents: row.driverPayoutCents,
      });
      assert.equal(row.contributionCents, identity);
      assert.ok(row.driverPayoutCents + 1e-9 >= row.prop22FloorCents);
      assert.equal(row.prop22Compliant, true);
    }
    assert.equal(day.unbatchedRetail.washCents, 0);
    assert.ok(day.combined.revenueCents > day.laundryOnly.revenueCents);
    const fee = 599;
    assert.equal(stripeCardFeeCents(fee, assumptions.stripe), Math.round((fee * 290) / 10_000) + 30);
  });

  it("treats Same-Day Stores revenue as the delivery fee, not retail goods", () => {
    const result = runSim({ seed: 3, ordersPerDay: 10, retailAttachRate: 0.6, trials: 1, retailFeeCents: 599 }, assumptions);
    const retail = result.cells[0].unbatchedRetail;
    assert.equal(Math.round(retail.revenueCents), retail.retailOrders * 599);
    assert.ok(retail.revenueCents < retail.retailOrders * 2000);
  });

  it("runs the CLI flags for json, markdown, and a WashHQ override", () => {
    const json = spawnSync(process.execPath, [SIM, "--seed", "1", "--orders-per-day", "10", "--retail-attach-rate", "0.2", "--trials", "1", "--json"], { encoding: "utf8" });
    assert.equal(json.status, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.seed, 1);
    assert.equal(parsed.cells.length, 1);
    assert.ok(parsed.cells[0].combined.miles > 0);

    const md = spawnSync(process.execPath, [SIM, "--seed", "1", "--orders-per-day", "10", "--retail-attach-rate", "0.2", "--trials", "1", "--markdown"], { encoding: "utf8" });
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /Executive summary/);
    assert.match(md.stdout, /--washhq-lat/);
    assert.match(md.stdout, /placeholder/);

    const moved = spawnSync(process.execPath, [SIM, "--seed", "1", "--orders-per-day", "10", "--retail-attach-rate", "0.2", "--trials", "1", "--washhq-lat", "33.61", "--washhq-lng", "-117.90", "--json"], { encoding: "utf8" });
    assert.equal(moved.status, 0, moved.stderr);
    const movedParsed = JSON.parse(moved.stdout);
    assert.equal(movedParsed.depot.placeholder, false);
    assert.notEqual(movedParsed.cells[0].combined.miles, parsed.cells[0].combined.miles);

    const help = spawnSync(process.execPath, [SIM, "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--orders-per-day/);
  });

  it("uses haversine miles in a known OC range", () => {
    const depot = assumptions.washhq;
    const newport = assumptions.zipPoints["92660"];
    const miles = haversineMiles(depot, newport);
    assert.ok(miles > 3 && miles < 12, `unexpected depot-to-Newport miles ${miles}`);
  });

  it("keeps laundry-only miles independent of retail attach rate", () => {
    const low = runSim({ seed: 8, ordersPerDay: 25, retailAttachRate: 0.2, trials: 1 }, assumptions);
    const high = runSim({ seed: 8, ordersPerDay: 25, retailAttachRate: 0.6, trials: 1 }, assumptions);
    assert.equal(low.cells[0].laundryOnly.miles, high.cells[0].laundryOnly.miles);
  });
});
