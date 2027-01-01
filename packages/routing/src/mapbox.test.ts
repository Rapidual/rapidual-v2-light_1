import { describe, expect, it } from "vitest";
import { fallbackMatrix } from "./geo.ts";
import { defaultMatrixGuard, matrixOrFallback, redactSecrets } from "./mapbox.ts";

const points = [
  { id: "d", lat: 33.6846, lng: -117.851 },
  { id: "a", lat: 33.70, lng: -117.82 },
];

function okMatrix(): Response {
  return new Response(JSON.stringify({
    code: "Ok",
    durations: [[0, 10], [10, 0]],
    distances: [[0, 100], [100, 0]],
  }), { status: 200 });
}

describe("mapbox fallback", () => {
  it("redacts tokens", () => {
    expect(redactSecrets("access_token=secret-token boom", "secret-token")).not.toContain("secret-token");
  });

  it("uses fallback when the token is missing or Matrix fails", async () => {
    const missing = await matrixOrFallback(points, null, fallbackMatrix);
    expect(missing.source).toBe("fallback");
    const failed = await matrixOrFallback(points, "token", fallbackMatrix, async () => {
      throw new Error("network");
    });
    expect(failed.source).toBe("fallback");
  });

  it("reuses a cached matrix and does not call Mapbox again", async () => {
    let calls = 0;
    const guard = defaultMatrixGuard();
    const fetchFn = async () => {
      calls += 1;
      return okMatrix();
    };
    const first = await matrixOrFallback(points, "token", fallbackMatrix, fetchFn, guard);
    const second = await matrixOrFallback(
      [{ id: "depot", lat: 33.6846, lng: -117.851 }, { id: "stop", lat: 33.70, lng: -117.82 }],
      "token",
      fallbackMatrix,
      fetchFn,
      guard,
    );
    expect(first.source).toBe("mapbox");
    expect(second.source).toBe("mapbox");
    expect(second.ids).toEqual(["depot", "stop"]);
    expect(calls).toBe(1);
    expect(guard.calls.count).toBe(1);
  });

  it("falls back when the request call cap or the monthly element cap is reached", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return okMatrix();
    };
    const callCap = defaultMatrixGuard();
    callCap.maxCalls = 0;
    const cappedCalls = await matrixOrFallback(points, "token", fallbackMatrix, fetchFn, callCap);
    expect(cappedCalls.source).toBe("fallback");

    const monthly = defaultMatrixGuard();
    monthly.usedElements = monthly.monthlyElementCap;
    const cappedMonth = await matrixOrFallback(points, "token", fallbackMatrix, fetchFn, monthly);
    expect(cappedMonth.source).toBe("fallback");
    expect(calls).toBe(0);
  });
});
