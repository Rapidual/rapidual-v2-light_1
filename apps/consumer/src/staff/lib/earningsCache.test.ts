import { describe, expect, it } from "vitest";
import {
  clearEarningsCache,
  earningsCacheKey,
  earningsCacheKeysForUser,
  type EarningsCacheStorage,
} from "./earningsCache";

describe("earnings cache identity", () => {
  it("keeps two drivers' ranges apart", () => {
    const a = earningsCacheKey("driver-a", "2026-12-07", "2026-12-13");
    const b = earningsCacheKey("driver-b", "2026-12-07", "2026-12-13");
    expect(a).not.toBe(b);
    expect(earningsCacheKeysForUser([a, b], "driver-a")).toEqual([a]);
  });

  it("clears only the signing-out driver, and every earnings key when the id is unknown", async () => {
    const stored = [
      earningsCacheKey("driver-a", "2026-12-10", "2026-12-10"),
      earningsCacheKey("driver-b", "2026-12-10", "2026-12-10"),
      "some-other-key",
    ];
    const removed: string[][] = [];
    const storage: EarningsCacheStorage = {
      getAllKeys: async () => stored,
      multiRemove: async (keys) => {
        removed.push([...keys]);
      },
    };
    expect(await clearEarningsCache(storage, "driver-a")).toEqual([stored[0]]);
    expect(await clearEarningsCache(storage, null)).toEqual([stored[0], stored[1]]);
    expect(removed[1]).not.toContain("some-other-key");
  });
});
