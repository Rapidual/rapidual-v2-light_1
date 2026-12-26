import { describe, expect, it } from "vitest";
import { isLiveTrackToken, lookupLiveTrack } from "./liveTrack";

describe("live tracking links", () => {
  it("accepts only HMAC-shaped tracking tokens", () => {
    expect(isLiveTrackToken("rdl1.abcdefghijklmnopqrstuvwxyz0123456789ABCDE.abcdefghijklmnopqrstuvwxyz0123456789ABCDE")).toBe(true);
    expect(isLiveTrackToken("11111111-1111-4111-8111-111111111111")).toBe(false);
    expect(isLiveTrackToken("nope")).toBe(false);
  });

  it("stays honest when the public function is not configured", async () => {
    const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await expect(lookupLiveTrack("rdl1.abcdefghijklmnopqrstuvwxyz0123456789ABCDE.abcdefghijklmnopqrstuvwxyz0123456789ABCDE")).resolves.toEqual({
      status: "unconfigured",
    });
    if (previousUrl) process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
  });
});
