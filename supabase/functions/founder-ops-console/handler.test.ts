import { describe, expect, it } from "vitest";
import { handleFounderOps, type OpsStore } from "./handler.ts";
import { emptySnapshotInput } from "../../../packages/ops-console/src/snapshot.ts";
import type { RawAppSetting } from "../../../packages/ops-console/src/types.ts";

function store(overrides: Partial<OpsStore> & { admin?: boolean; founder?: boolean; user?: boolean } = {}): OpsStore {
  const settings: RawAppSetting[] = [
    { key: "on_demand", value: { enabled: false, driver_offers: "off" } },
    { key: "laundry_care", value: { enabled: false } },
  ];
  return {
    lookupUser: async () => {
      if (overrides.user === false) return null;
      return {
        id: "user-1",
        appMetadata: overrides.founder ? { role: "founder" } : {},
      };
    },
    loadProfile: async () => ({ is_admin: overrides.admin !== false && !overrides.founder ? true : overrides.admin === true }),
    loadSnapshot: async (now) => {
      const input = emptySnapshotInput(now);
      input.settings = settings;
      return input;
    },
    loadSettings: async () => settings,
    saveSetting: async (key, value) => {
      const row = settings.find((item) => item.key === key);
      if (row) row.value = value;
    },
    audit: () => undefined,
    ...overrides,
  };
}

describe("founder-ops-console handler", () => {
  it("fails closed with 401 when Authorization is missing", async () => {
    const result = await handleFounderOps({ method: "POST", authorization: null, body: { action: "snapshot" } }, store());
    expect(result.status).toBe(401);
  });

  it("fails closed with 401 when the JWT is invalid", async () => {
    const result = await handleFounderOps(
      { method: "POST", authorization: "Bearer bad", body: { action: "snapshot" } },
      store({ user: false, lookupUser: async () => null }),
    );
    expect(result.status).toBe(401);
  });

  it("fails closed with 403 for a signed-in non-admin", async () => {
    const result = await handleFounderOps(
      { method: "POST", authorization: "Bearer tok", body: { action: "snapshot" } },
      store({
        admin: false,
        loadProfile: async () => ({ is_admin: false }),
        lookupUser: async () => ({ id: "cust-1", appMetadata: {} }),
      }),
    );
    expect(result.status).toBe(403);
  });

  it("returns a real empty snapshot for an admin", async () => {
    const result = await handleFounderOps(
      { method: "POST", authorization: "Bearer tok", body: { action: "snapshot" } },
      store({ admin: true }),
    );
    expect(result.status).toBe(200);
    const body = result.body as { dispatch: { activeCount: number; orders: unknown[] } };
    expect(body.dispatch.activeCount).toBe(0);
    expect(body.dispatch.orders).toEqual([]);
  });

  it("lets a founder claim through without is_admin", async () => {
    const result = await handleFounderOps(
      { method: "POST", authorization: "Bearer tok", body: { action: "snapshot" } },
      store({
        founder: true,
        admin: false,
        lookupUser: async () => ({ id: "founder-1", appMetadata: { founder: true } }),
        loadProfile: async () => ({ is_admin: false }),
      }),
    );
    expect(result.status).toBe(200);
  });

  it("refuses a high-impact toggle without confirmation", async () => {
    const result = await handleFounderOps(
      {
        method: "POST",
        authorization: "Bearer tok",
        body: { action: "toggle", key: "on_demand", path: "enabled", value: true },
      },
      store({ admin: true }),
    );
    expect(result.status).toBe(409);
  });

  it("applies a confirmed toggle and returns an audit record", async () => {
    const audits: Record<string, unknown>[] = [];
    const backing = store({ admin: true, audit: (line) => audits.push(line) });
    const result = await handleFounderOps(
      {
        method: "POST",
        authorization: "Bearer tok",
        body: { action: "toggle", key: "on_demand", path: "enabled", value: true, confirm: "TOGGLE ON DEMAND" },
      },
      backing,
    );
    expect(result.status).toBe(200);
    const body = result.body as { ok: boolean; audit: { key: string; next: unknown } };
    expect(body.ok).toBe(true);
    expect(body.audit.key).toBe("on_demand");
    expect(audits).toHaveLength(1);
  });
});
