import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest, parseComputeBody } from "./http.ts";
import type { DistanceStore } from "./types.ts";

/** SYNTHETIC TEST DATA. The depot row in this file is an invented fixture. */
const LABEL = "SYNTHETIC TEST DATA";

function closedStore(lat: number | null, lng: number | null): DistanceStore {
  const unexpected = () => Promise.reject(new Error("should not touch the database"));
  return {
    readDepot: () => Promise.resolve(lat == null && lng == null
      ? { lat, lng, isPlaceholder: false, updatedAt: "2026-07-01T00:00:00Z" }
      : null),
    readRetailers: unexpected,
    readCompletedStops: unexpected,
    readExisting: unexpected,
    writeDay: unexpected,
  };
}

Deno.test("null depot responds depot_not_configured and writes nothing", async () => {
  assertEquals(LABEL, "SYNTHETIC TEST DATA");
  const response = await handleRequest(new Request("http://localhost/functions/v1/compute-route-distances", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "Content-Type": "application/json" },
    body: "{}",
  }), {
    authorize: () => Promise.resolve(true),
    store: closedStore(null, null),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    now: () => new Date("2026-07-04T06:30:00Z"),
    directions: () => Promise.reject(new Error("directions should not be called")),
  });
  assertEquals(response.status, 422);
  assertEquals(await response.json(), { ok: false, code: "depot_not_configured" });
});

Deno.test("callers who are not service role or admin are forbidden", async () => {
  const response = await handleRequest(new Request("http://localhost/functions/v1/compute-route-distances", {
    method: "POST",
    body: "{}",
  }), {
    authorize: () => Promise.resolve(false),
    store: closedStore(null, null),
    depotId: "washhq",
    mapboxToken: null,
    now: () => new Date("2026-07-04T06:30:00Z"),
    directions: () => Promise.reject(new Error("directions should not be called")),
  });
  assertEquals(response.status, 403);
  assertEquals(await response.json(), { ok: false, code: "forbidden" });
});

Deno.test("the body accepts a date, a driver, and force", () => {
  assertEquals(parseComputeBody({}), { ok: true, body: {} });
  assertEquals(parseComputeBody({ service_date: "2026-07-03", driver_id: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB", force: true }), {
    ok: true,
    body: { serviceDate: "2026-07-03", driverId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", force: true },
  });
  assertEquals(parseComputeBody({ service_date: "2026-02-31" }).ok, false);
  assertEquals(parseComputeBody({ force: "yes" }).ok, false);
});
