import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  user: { id: "drv-1" } as { id: string } | null,
  profile: { is_admin: false, is_driver: true } as { is_admin: boolean; is_driver: boolean } | null,
};

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("npm:@supabase/supabase-js@2", () => ({
  createClient: (_url: string, _key: string, opts?: { global?: { headers?: { Authorization?: string } } }) => ({
    auth: {
      getUser: async () => ({ data: { user: opts?.global ? state.user : null } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.profile }),
        }),
      }),
    }),
  }),
}));

(globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv.set("SUPABASE_URL", "http://local");
(globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv.set("SUPABASE_SERVICE_ROLE_KEY", "service");
(globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv.set("SUPABASE_ANON_KEY", "anon");

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown, auth = true) => handler()(new Request("http://local/record-stop-event", {
  method: "POST",
  headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer driver" } : {}) },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  state.user = { id: "drv-1" };
  state.profile = { is_admin: false, is_driver: true };
});

describe("record-stop-event", () => {
  it("only accepts POST", async () => {
    const res = await handler()(new Request("http://local/record-stop-event", { method: "GET" }));
    expect(res.status).toBe(405);
  });
  it("refuses a call with no session", async () => {
    expect((await post({ driver_id: "drv-1" }, false)).status).toBe(401);
  });
  it("refuses a driver recording someone else's stop", async () => {
    expect((await post({ driver_id: "drv-2", stop_id: "s1", kind: "arrive", source: "tap" })).status).toBe(401);
  });
  it("refuses a customer", async () => {
    state.profile = { is_admin: false, is_driver: false };
    expect((await post({ driver_id: "drv-1", stop_id: "s1", kind: "arrive", source: "tap" })).status).toBe(401);
  });
  it("needs at least one event", async () => {
    const res = await post({ driver_id: "drv-1", events: [] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "events required" });
  });
});
