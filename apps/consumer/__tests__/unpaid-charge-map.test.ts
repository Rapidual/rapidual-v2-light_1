import { supabase } from "@/lib/supabase";
import { loadUnpaidCharge, readHeldOrder } from "@/data/repo";
import {
  countedChargeStatus,
  laundryActivitySubtitle,
  mapUnpaidChargeRow,
  orderPaymentStatusCopy,
  receiptAttentionCopy,
  UNPAID_CHARGE_STATUSES,
  type UnpaidChargeRow,
} from "@/data/unpaidCharge";

jest.mock("@/lib/live", () => ({
  isLive: jest.fn(async () => true), ownerId: jest.fn(async () => "user_1"),
  currentUserId: jest.fn(async () => "user_1"),
}));

jest.mock("@/lib/payments", () => ({
  listSavedCards: jest.fn(async () => ({ ok: true, cards: [
    { id: "pm_1", brand: "Visa", last4: "4242", exp: "12/30", isDefault: true },
  ] })),
}));

const ORDER = "11111111-1111-4111-8111-111111111111";

function row(overrides: Partial<UnpaidChargeRow> = {}): UnpaidChargeRow {
  return {
    id: ORDER,
    amount_cents: 1800,
    bag_count: 3,
    scheduled_for: "2026-12-15T16:00:00Z",
    stripe_payment_method_id: "pm_1",
    payment_status: "authentication_required",
    counted_at: "2026-12-15T18:00:00Z",
    paid: false,
    ...overrides,
  };
}

interface QueryCall {
  method: string;
  args: unknown[];
}

/** No on-demand job for the order, so the whole charge is due. */
const scheduled = { select: () => scheduled, setHeader: () => scheduled, eq: () => scheduled, maybeSingle: async () => ({ data: null, error: null }) };

function builder(result: { data: unknown; error: { code?: string; message?: string } | null }, calls: QueryCall[]) {
  const api = {
    select(columns: string) {
      calls.push({ method: "select", args: [columns] });
      return api;
    },
    in(column: string, values: readonly string[]) {
      calls.push({ method: "in", args: [column, values] });
      return api;
    },
    eq(column: string, value: unknown) {
      calls.push({ method: "eq", args: [column, value] });
      return api;
    },
    not(column: string, op: string, value: null) {
      calls.push({ method: "not", args: [column, op, value] });
      return api;
    },
    order(column: string, options: { ascending: boolean }) {
      calls.push({ method: "order", args: [column, options] });
      return api;
    },
    limit(count: number) {
      calls.push({ method: "limit", args: [count] });
      return Promise.resolve(result);
    },
  };
  return api;
}

describe("unpaid charge mapping", () => {
  const card = { brand: "Visa", last4: "4242" };

  it("maps authentication_required without a client secret and does not block booking", () => {
    const charge = mapUnpaidChargeRow(row(), card, true);
    expect(charge).toMatchObject({
      kind: "authentication_required",
      orderId: ORDER,
      amountCents: 1800,
      blockBooking: false,
    });
    expect(charge && "clientSecret" in charge).toBe(false);
    expect(charge).not.toBeNull();
    if (!charge) return;
    expect(orderPaymentStatusCopy("authentication_required")).toBe("Verify your card");
    expect(receiptAttentionCopy(charge)).toMatch(/Verify the card/);
    expect(countedChargeStatus("authentication_required", 3)).toBe("Counted 3 bags · Verify your card · View receipt");
    expect(laundryActivitySubtitle({
      bagCount: 3,
      activityStatus: "in_progress",
      counted: false,
      paymentStatus: "authentication_required",
    })).toBe("3 bags · In progress · Verify your card");
  });

  it("keeps payment_needed as its own kind and can block booking", () => {
    const charge = mapUnpaidChargeRow(row({ payment_status: "payment_needed" }), card, true);
    expect(charge?.kind).toBe("payment_needed");
    expect(charge?.blockBooking).toBe(true);
    expect(laundryActivitySubtitle({
      bagCount: 1,
      activityStatus: "completed",
      counted: false,
      paymentStatus: "payment_needed",
    })).toBe("1 bag · Delivered · billed after count");
  });

  it("drops a row without a counted charge or a known card", () => {
    expect(mapUnpaidChargeRow(row({ counted_at: null }), card, true)).toBeNull();
    expect(mapUnpaidChargeRow(row({ payment_status: "charged" }), card, true)).toBeNull();
    expect(mapUnpaidChargeRow(row(), null, true)).toBeNull();
  });
});

describe("loadUnpaidCharge query", () => {
  const calls: QueryCall[] = [];
  const client = supabase as unknown as { from: jest.Mock; rpc: jest.Mock };
  const originalFrom = client.from;

  afterEach(() => {
    client.from = originalFrom;
  });

  beforeEach(() => {
    calls.length = 0;
    client.rpc = jest.fn(async () => ({ data: { block_booking_when_unpaid: true }, error: null }));
    client.from = jest.fn((table: string) => (table === "jobs" ? scheduled : builder({
      data: [row()],
      error: null,
    }, calls)));
  });

  it("asks for both charge statuses and does not select a client secret", async () => {
    const loaded = await loadUnpaidCharge(ORDER);
    expect(loaded.status).toBe("charge");
    if (loaded.status !== "charge") return;
    expect(loaded.charge.kind).toBe("authentication_required");
    expect(loaded.charge.blockBooking).toBe(false);
    const statusFilter = calls.find((call) => call.method === "in");
    expect(statusFilter?.args[0]).toBe("payment_status");
    expect(statusFilter?.args[1]).toEqual([...UNPAID_CHARGE_STATUSES]);
    const selects = calls.filter((call) => call.method === "select").map((call) => String(call.args[0]));
    expect(selects).toHaveLength(1);
    expect(selects[0]).not.toContain("client_secret");
    expect(calls.some((call) => call.method === "eq" && call.args[0] === "id" && call.args[1] === ORDER)).toBe(true);
    expect(client.from.mock.calls).toEqual([["orders"], ["jobs"]]);
  });
});

describe("readHeldOrder", () => {
  function single(result: { data: unknown; error: { message?: string } | null }) {
    const api = {
      select() { return api; },
      setHeader() { return api; },
      eq() { return api; },
      maybeSingle() { return Promise.resolve(result); },
    };
    return api;
  }

  const row = {
    id: ORDER,
    paid: false,
    payment_status: "authentication_required",
    amount_cents: 1800,
    bag_count: 3,
    scheduled_for: "2026-12-15T16:00:00Z",
    stripe_payment_method_id: "pm_1",
    counted_at: "2026-12-15T18:00:00Z",
  };

  beforeEach(() => {
    const client = supabase as unknown as { from: jest.Mock };
    client.from = jest.fn(() => single({ data: row, error: null }));
  });

  it("reads paid or charged as a positive settled signal", async () => {
    const client = supabase as unknown as { from: jest.Mock };
    client.from = jest.fn(() => single({ data: { ...row, paid: true, payment_status: "charged" }, error: null }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "paid" });
    client.from = jest.fn(() => single({ data: { ...row, paid: false, payment_status: "charged" }, error: null }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "paid" });
  });

  it("keeps a 3DS row holding and does not treat a missing card or an unknown status as paid", async () => {
    expect(await readHeldOrder(ORDER)).toEqual({ status: "holding" });
    const client = supabase as unknown as { from: jest.Mock };
    client.from = jest.fn(() => single({ data: { ...row, payment_status: "method_saved" }, error: null }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "unknown" });
    client.from = jest.fn(() => single({ data: null, error: null }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "unknown" });
    client.from = jest.fn(() => single({ data: null, error: { message: "down" } }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "unknown" });
  });

  it("treats payment_status paid as settled even when the paid flag is false", async () => {
    const client = supabase as unknown as { from: jest.Mock };
    client.from = jest.fn(() => single({ data: { ...row, paid: false, payment_status: "paid" }, error: null }));
    expect(await readHeldOrder(ORDER)).toEqual({ status: "paid" });
  });

  it("payment_needed can update the card; failed and canceled cannot be retried", async () => {
    const client = supabase as unknown as { from: jest.Mock };
    client.from = jest.fn(() => single({ data: { ...row, payment_status: "payment_needed" }, error: null }));
    const needed = await readHeldOrder(ORDER);
    expect(needed.status).toBe("needs_card");
    if (needed.status === "needs_card") expect(needed.charge?.orderId).toBe(ORDER);
    client.from = jest.fn(() => single({ data: { ...row, payment_status: "failed" }, error: null }));
    const failed = await readHeldOrder(ORDER);
    expect(failed.status).toBe("closed");
    client.from = jest.fn(() => single({ data: { ...row, payment_status: "canceled" }, error: null }));
    const canceled = await readHeldOrder(ORDER);
    expect(canceled.status).toBe("closed");
    if (canceled.status === "closed") expect(canceled.message).toMatch(/canceled/i);
  });
});
