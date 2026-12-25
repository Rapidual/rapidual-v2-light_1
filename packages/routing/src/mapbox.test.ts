import { describe, expect, it } from "vitest";
import { fallbackMatrix } from "./geo.ts";
import { matrixOrFallback, redactSecrets } from "./mapbox.ts";

describe("mapbox fallback", () => {
  it("redacts tokens", () => {
    expect(redactSecrets("access_token=secret-token boom", "secret-token")).not.toContain("secret-token");
  });

  it("uses fallback when the token is missing or Matrix fails", async () => {
    const points = [
      { id: "d", lat: 33.6846, lng: -117.851 },
      { id: "a", lat: 33.70, lng: -117.82 },
    ];
    const missing = await matrixOrFallback(points, null, fallbackMatrix);
    expect(missing.source).toBe("fallback");
    const failed = await matrixOrFallback(points, "token", fallbackMatrix, async () => {
      throw new Error("network");
    });
    expect(failed.source).toBe("fallback");
  });
});
