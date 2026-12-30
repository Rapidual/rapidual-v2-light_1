import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

const ME = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const MINE = "aaaaaaaa-0000-4000-8000-000000000001";
const STORE_MINE = "cccccccc-0000-4000-8000-000000000003", STORE_THEIRS = "dddddddd-0000-4000-8000-000000000004";
const CARRIED = "bbbbbbbb-0000-4000-8000-000000000002";

type Row = Record<string, unknown>;
let mockUser: string | null = null;
let mockTables: Record<string, Row[]> = {};

// Behaves like the API for someone who drives for Rapidual: the database lets
// them see the rows on their route, so only the filter keeps those out.
jest.mock("@/lib/env", () => ({ env: { supabaseUrl: "http://local.test", supabaseAnonKey: "anon" } }));
jest.mock("@/lib/payments", () => ({ listSavedCards: async () => ({ ok: true, cards: [] }) }));
jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: mockUser ? { user: { id: mockUser } } : null } }),
      getUser: async () => ({ data: { user: mockUser ? { id: mockUser } : null } }),
    },
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      let rows = [...(mockTables[table] ?? [])];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (column: string, value: unknown) => { rows = rows.filter((r) => r[column] === value); return chain; },
        in: (column: string, values: unknown[]) => { rows = rows.filter((r) => values.includes(r[column])); return chain; },
        not: (column: string) => { rows = rows.filter((r) => r[column] != null); return chain; },
        gte: () => chain, order: () => chain, limit: () => chain, setHeader: () => chain,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
      };
      return chain;
    },
  },
}));

import { fetchActivity, fetchLastBagCount, fetchLiveOrder, fetchPickupHistory, fetchUnpaidCharge, readHeldOrder } from "../src/data/repo";
import { fetchCountedCharge } from "../src/data/countedCharge";
import { fetchReceipt } from "../src/data/receipt";
import { fetchTrack } from "../src/data/track";
import { fetchAddresses } from "../src/lib/addresses";
import { resolveOrderDestination } from "../src/lib/orders";

const order = (id: string, user: string, bags: number, extra: Row = {}): Row => ({
  id, user_id: user, stage: "delivered", bag_count: bags, amount_cents: bags * 650, paid: true, payment_status: "charged",
  scheduled_for: "2027-01-04T17:00:00Z", created_at: "2027-01-03T17:00:00Z", counted_at: "2027-01-04T20:00:00Z",
  stripe_payment_method_id: "pm_1", bags: [], stops: [], custody_photos: [], ...extra,
});

beforeEach(() => {
  mockUser = ME;
  mockTables = {
    orders: [order(CARRIED, CUSTOMER, 5), order(MINE, ME, 2)],
    shop_orders: [{ id: STORE_THEIRS, user_id: CUSTOMER }, { id: STORE_MINE, user_id: ME }],
    addresses: [
      { id: "a-theirs", user_id: CUSTOMER, label: "Home", line1: "2 Customer Way", city: "Newport Beach", state: "CA", zip: "92660" },
      { id: "a-mine", user_id: ME, label: "Home", line1: "1 My St", city: "Irvine", state: "CA", zip: "92614" },
    ],
  };
});

describe("a driver using the customer app", () => {
  it("sees only their own orders in Activity", async () => {
    expect((await fetchActivity())?.map((i) => i.id).sort()).toEqual([MINE]);
  });

  it("cannot open an order they carried", async () => {
    expect(await fetchLiveOrder(CARRIED)).toBeNull();
    expect((await fetchTrack(CARRIED)).status).toBe("missing");
    expect((await fetchReceipt(CARRIED)).status).toBe("missing");
    expect((await resolveOrderDestination(CARRIED)).kind).toBe("missing");
    expect((await resolveOrderDestination(STORE_THEIRS)).kind).toBe("missing");
    expect((await readHeldOrder(CARRIED)).status).toBe("unknown");
    expect(await fetchCountedCharge(CARRIED)).toBeNull();
  });

  it("still opens their own", async () => {
    expect((await fetchLiveOrder(MINE))?.id).toBe(MINE);
    expect((await fetchReceipt(MINE)).status).toBe("ready");
    expect((await resolveOrderDestination(MINE)).kind).toBe("laundry");
    expect((await resolveOrderDestination(STORE_MINE)).kind).toBe("store");
    expect((await readHeldOrder(MINE)).status).toBe("paid");
  });

  it("does not take a carried order for their history, bag count, or a charge they owe", async () => {
    mockTables.orders = [order(CARRIED, CUSTOMER, 5, { paid: false, payment_status: "payment_needed" }), order(MINE, ME, 2)];
    expect(await fetchPickupHistory()).toHaveLength(1);
    expect(await fetchLastBagCount()).toBe(2);
    expect(await fetchUnpaidCharge()).toBeNull();
    expect(await fetchUnpaidCharge(CARRIED)).toBeNull();
  });

  it("sees only their own saved addresses", async () => {
    expect((await fetchAddresses())?.map((a) => a.line1)).toEqual(["1 My St"]);
  });
});

it("reads nothing when signed out", async () => {
  mockUser = null;
  expect(await fetchActivity()).toBeNull();
  expect(await fetchAddresses()).toBeNull();
  expect((await fetchTrack(MINE)).status).toBe("error");
});

it("every read of orders, store orders, or addresses in the app is filtered by owner", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const root = join(__dirname, "..");
  const reads: string[] = [];
  const unfiltered: string[] = [];
  for (const path of [...files(join(root, "src")), ...files(join(root, "app"))]) {
    // One entry per query, up to the end of its statement or list item.
    for (const query of readFileSync(path, "utf8").split(/(?=\.from\("(?:orders|retail_orders|addresses)"\))/).slice(1)) {
      const chain = query.split(/;\n|\),\n/)[0]!;
      if (!/^\.from\("\w+"\)\s*\.select\(/.test(chain)) continue;
      reads.push(path);
      if (!chain.includes('.eq("user_id",')) unfiltered.push(`${path.slice(root.length + 1)}: ${chain.slice(0, 80)}`);
    }
  }
  expect(reads.length).toBeGreaterThanOrEqual(12);
  expect(unfiltered).toEqual([]);
});
