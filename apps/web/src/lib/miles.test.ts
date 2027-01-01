import { afterEach, describe, expect, it, vi } from "vitest";
import { measuringMiles } from "./miles";

const answers = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
afterEach(() => vi.unstubAllEnvs());

describe("miles on the home page", () => {
  it("says measuring only when the server says yes", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    expect(await measuringMiles(answers(true))).toBe(true);
    expect(await measuringMiles(answers(false))).toBe(false);
    expect(await measuringMiles(answers({ message: "no function" }, 404))).toBe(false);
    expect(await measuringMiles(answers("true"))).toBe(false);
    expect(await measuringMiles(vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBe(false);
  });
  it("asks nobody when the site has no server", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const ask = answers(true);
    expect(await measuringMiles(ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});
