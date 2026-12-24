import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

const mockRpc = jest.fn();
const mockSelects: [string, string][] = [];
let mockTables: Record<string, unknown[]> = {};

jest.mock("@/lib/env", () => ({ env: { supabaseUrl: "http://local.test", supabaseAnonKey: "anon" } }));
jest.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: "d1" } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: "d1" } } }, error: null }),
    },
    rpc: (name: string, args: unknown) => mockRpc(name, args),
    from: (table: string) => {
      const result = { data: mockTables[table] ?? [], error: null };
      const chain: Record<string, unknown> = {
        select: (columns: string) => { mockSelects.push([table, columns]); return chain; },
        eq: () => chain, gte: () => chain, lte: () => chain, order: () => chain,
        maybeSingle: async () => ({ data: (mockTables[table] ?? [])[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok),
      };
      return chain;
    },
  },
}));

import { loadLiveOps } from "../src/data/ops";

const stop = (id: string, order: string | null) => ({
  id, service_date: "2027-01-04", seq: 1, kind: "laundry_pickup", status: "pending", order_id: order,
  retail_order_id: null, customer_name: "Test", address_line: "1 Test St", lat: 33.6, lng: -117.9,
});

beforeEach(() => {
  mockRpc.mockReset();
  mockSelects.length = 0;
  mockTables = {
    profiles: [{ full_name: "Dee", is_driver: true, is_washhq: false, is_admin: false }],
    stops: [stop("s1", "o1"), stop("s2", "o1"), stop("s3", null)],
  };
});

it("reads wash preferences through staff_orders, once per order", async () => {
  mockRpc.mockResolvedValue({ data: [{ id: "o1", preferences: { detergent: "free_clear" } }], error: null });
  const loaded = await loadLiveOps();
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith("staff_orders", { p_orders: ["o1"] });
  if (loaded.mode !== "live") throw new Error(JSON.stringify(loaded));
  expect(loaded.world.stops.map((s) => s.preferences)).toEqual([{ detergent: "free_clear" }, { detergent: "free_clear" }, undefined]);
  expect(mockSelects.find(([table]) => table === "stops")?.[1]).toBe("*");
});

it("still shows the route when preferences cannot load", async () => {
  mockRpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "no function" } });
  const loaded = await loadLiveOps();
  if (loaded.mode !== "live") throw new Error(JSON.stringify(loaded));
  expect(loaded.world.stops).toHaveLength(3);
  expect(loaded.world.stops[0]!.preferences).toBeUndefined();
});

it("reads the orders table only for the driver's own laundry", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const root = join(__dirname, "..");
  const readers = [...files(join(root, "src")), ...files(join(root, "app"))]
    .filter((path) => /from\("orders"\)|orders\(/.test(readFileSync(path, "utf8").replace(/staff_orders\(/g, "")))
    .map((path) => path.slice(root.length + 1));
  // Both are the account-deletion flow, which lists the driver's own orders.
  expect(readers.sort()).toEqual(["app/(app)/track.tsx", "src/lib/deletionPreview.ts"]);
});
