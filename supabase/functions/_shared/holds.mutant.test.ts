import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn(async () => ({ data: 1, error: null })));

vi.mock("./clients.ts", () => ({
  adminClient: { rpc, from: vi.fn() },
  stripeConfigured: () => false,
  userClient: () => ({}),
  stripe: {},
}));

import { holdsEnabledForOrderCustomer } from "./holds.ts";

const USER = "a35af001-0000-4000-8000-0000000000af";

function env() {
  return (globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv;
}

beforeEach(() => {
  rpc.mockClear();
  env().clear();
  env().set("LAUNDRY_3DS_HOLDS_ALLOWLIST", USER);
});

describe("holds flag rows", () => {
  it("Q12 an invalid flag writes one laundry-3ds-flag row and enables nobody", async () => {
    env().set("LAUNDRY_3DS_HOLDS_ENABLED", "TRUE");
    const enabled = await holdsEnabledForOrderCustomer(USER);
    expect(enabled).toBe(false);
    expect(rpc).toHaveBeenCalledWith("record_open_backend_error", expect.objectContaining({
      p_source: "laundry-3ds-flag",
    }));
  });
});
