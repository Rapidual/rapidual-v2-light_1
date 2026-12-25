import { describe, expect, it } from "vitest";
import { fallbackMatrix } from "./geo.ts";
import { defaultMatrixGuard, mapboxFallbackSwitchOn, matrixOrFallback } from "./mapbox.ts";
import { runRoutingPreflight } from "./preflight.ts";

const points = [
  { id: "d", lat: 33.6846, lng: -117.851 },
  { id: "a", lat: 33.70, lng: -117.82 },
];

function resilienceGuard(timeoutMs = 30) {
  const guard = defaultMatrixGuard();
  guard.resilience = { enabled: true, timeoutMs };
  guard.consecutiveFailures = { count: 0 };
  guard.circuitOpen = { value: false };
  return guard;
}

describe("routing fallback preflight", () => {
  it("keeps the live switch off unless the env value is 1 or true", () => {
    expect(mapboxFallbackSwitchOn(undefined)).toBe(false);
    expect(mapboxFallbackSwitchOn("")).toBe(false);
    expect(mapboxFallbackSwitchOn("false")).toBe(false);
    expect(mapboxFallbackSwitchOn("1")).toBe(true);
    expect(mapboxFallbackSwitchOn("true")).toBe(true);
  });

  it("falls back when Mapbox is slow, rate-limited, or unavailable", async () => {
    const slow = await matrixOrFallback(points, "token", fallbackMatrix, async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return new Response(JSON.stringify({
        code: "Ok",
        durations: [[0, 10], [10, 0]],
        distances: [[0, 100], [100, 0]],
      }), { status: 200 });
    }, resilienceGuard(20));
    expect(slow.source).toBe("fallback");

    const limited = await matrixOrFallback(
      points,
      "token",
      fallbackMatrix,
      async () => new Response(JSON.stringify({ message: "Too Many Requests" }), { status: 429 }),
      resilienceGuard(),
    );
    expect(limited.source).toBe("fallback");

    const down = await matrixOrFallback(points, "token", fallbackMatrix, async () => {
      throw new Error("network");
    }, resilienceGuard());
    expect(down.source).toBe("fallback");
  });

  it("opens the circuit after a rate limit so later calls skip Mapbox", async () => {
    let calls = 0;
    const guard = resilienceGuard();
    const fetchFn = async () => {
      calls += 1;
      return new Response(JSON.stringify({ message: "Too Many Requests" }), { status: 429 });
    };
    const first = await matrixOrFallback(points, "token", fallbackMatrix, fetchFn, guard);
    const second = await matrixOrFallback(
      [{ id: "depot", lat: 33.68, lng: -117.85 }, { id: "stop", lat: 33.71, lng: -117.81 }],
      "token",
      fallbackMatrix,
      fetchFn,
      guard,
    );
    expect(first.source).toBe("fallback");
    expect(second.source).toBe("fallback");
    expect(guard.circuitOpen?.value).toBe(true);
    expect(calls).toBe(1);
  });

  it("does not apply the timeout when the live switch is off", async () => {
    const matrix = await matrixOrFallback(points, "token", fallbackMatrix, async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return new Response(JSON.stringify({
        code: "Ok",
        durations: [[0, 10], [10, 0]],
        distances: [[0, 100], [100, 0]],
      }), { status: 200 });
    });
    expect(matrix.source).toBe("mapbox");
  });

  it("passes the simulated deploy preflight and never echoes a token", async () => {
    const report = await runRoutingPreflight({
      switchValue: null,
      token: "secret-preflight-token",
      live: false,
      timeoutMs: 25,
    });
    expect(report.enabled).toBe(false);
    expect(report.ready).toBe(true);
    expect(report.token_configured).toBe(true);
    expect(report.offers_created).toBe(false);
    expect(report.persisted).toBe(false);
    expect(JSON.stringify(report)).not.toContain("secret-preflight-token");
    expect(report.probes.map((probe) => probe.id)).toEqual([
      "missing_token",
      "slow_mapbox",
      "rate_limited",
      "unavailable",
      "mapbox_5xx",
      "healthy_mapbox",
      "fallback_plan",
      "customer_eta",
      "live_mapbox",
    ]);
  });

  it("runs an optional live probe through the injected fetch and still redacts the token", async () => {
    const report = await runRoutingPreflight({
      enabled: true,
      token: "live-secret-token",
      live: true,
      timeoutMs: 25,
      fetchFn: async () => new Response(JSON.stringify({
        code: "Ok",
        durations: [[0, 90], [90, 0]],
        distances: [[0, 400], [400, 0]],
      }), { status: 200 }),
    });
    expect(report.enabled).toBe(true);
    expect(report.live).toBe(true);
    expect(report.ready).toBe(true);
    expect(report.probes.find((probe) => probe.id === "live_mapbox")?.matrixSource).toBe("mapbox");
    expect(JSON.stringify(report)).not.toContain("live-secret-token");
  });
});
