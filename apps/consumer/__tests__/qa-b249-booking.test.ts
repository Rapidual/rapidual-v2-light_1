/** QA: booking store + repo.fetchUnpaidCharge consume the new {ok} result (PR #58 a05ee27). */
import { supabase } from "@/lib/supabase";
import { useBooking } from "@/store/booking";
import { fetchUnpaidCharge } from "@/data/repo";

jest.mock("@/lib/addresses", () => ({ fetchAddresses: jest.fn(async () => [{ id: "a1111111-1111-4111-8111-111111111111", label: "Home", line1: "1 Main", city: "Irvine", state: "CA", zip: "92618", lat: 33.68, lng: -117.8, verifiedSource: "mapbox_search" }]) }));
jest.mock("@/lib/live", () => ({ isLive: jest.fn(async () => true), ownerId: jest.fn(async () => "user_1"), currentUserId: jest.fn(async () => "u") }));
jest.mock("@/lib/pickupDays", () => ({ fetchPickupSlots: jest.fn(async () => []), fetchClosedDates: jest.fn(async () => []) }));
jest.mock("@/data/repo", () => {
  const actual = jest.requireActual("@/data/repo");
  return { ...actual, fetchLastBagCount: jest.fn(async () => 2), committedBagsFor: jest.fn(async () => null), cancelOrder: jest.fn(async () => true) };
});

const invoke = supabase.functions.invoke as unknown as jest.Mock;
const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };
const mc = { id: "pm_mc", brand: "Mastercard", last4: "0005", exp: "11/28", isDefault: false };

describe("booking store card selection", () => {
  beforeEach(() => { invoke.mockReset(); useBooking.setState({ card: null, load: "idle" }); });
  it.each([
    ["offline", { data: null, error: { name: "FunctionsFetchError" } }],
    ["404", { data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } }],
    ["ok:false", { data: { ok: false }, error: null }],
  ])("list %s -> no card (never a sample card), booking still loads", async (_n, reply) => {
    invoke.mockResolvedValue(reply);
    await useBooking.getState().refresh();
    expect(useBooking.getState().card).toBeNull();
    expect(useBooking.getState().load).toBe("ready");
  });
  it("list thrown -> no card", async () => {
    invoke.mockRejectedValue(new Error("x"));
    await useBooking.getState().refresh();
    expect(useBooking.getState().card).toBeNull();
  });
  it("picks the default card; falls back to the first; empty list -> null", async () => {
    invoke.mockResolvedValue({ data: { ok: true, cards: [mc, visa] }, error: null });
    await useBooking.getState().refresh();
    expect(useBooking.getState().card?.id).toBe("pm_visa");
    invoke.mockResolvedValue({ data: { ok: true, cards: [{ ...mc }, { ...visa, isDefault: false }] }, error: null });
    await useBooking.getState().refresh();
    expect(useBooking.getState().card?.id).toBe("pm_mc");
    invoke.mockResolvedValue({ data: { ok: true, cards: [] }, error: null });
    await useBooking.getState().refresh();
    expect(useBooking.getState().card).toBeNull();
  });
  it("a card that was shown and then the list fails on refresh: card is cleared, not kept", async () => {
    invoke.mockResolvedValue({ data: { ok: true, cards: [visa] }, error: null });
    await useBooking.getState().refresh();
    expect(useBooking.getState().card?.id).toBe("pm_visa");
    invoke.mockRejectedValue(new Error("offline"));
    await useBooking.getState().refresh();
    expect(useBooking.getState().card).toBeNull();
  });
  it("[BUG-S4] a failed card list is distinguishable from 'this user has no card' (so the sheet does not offer 'Add a card' and a second SetupIntent to a user who has one)", async () => {
    invoke.mockRejectedValue(new Error("offline"));
    await useBooking.getState().refresh();
    const s = useBooking.getState() as unknown as Record<string, unknown>;
    expect(s.cardLoad === "error" || s.cardError === true || s.card === undefined).toBe(true);
  });
});

describe("repo.fetchUnpaidCharge with the new list result", () => {
  function mockOrders(row: Record<string, unknown> | null) {
    const chain: Record<string, unknown> = {};
    const q = { select: () => q, setHeader: () => q, eq: () => q, in: () => q, not: () => q, order: () => q, limit: () => Promise.resolve({ data: row ? [row] : [], error: null }), maybeSingle: () => Promise.resolve({ data: null, error: null }) };
    Object.assign(chain, q);
    (supabase.from as jest.Mock).mockImplementation(() => q);
    (supabase as unknown as { rpc: jest.Mock }).rpc = jest.fn(async () => ({ data: null, error: null }));
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: "u" } } } });
  }
  const row = { id: "o1", amount_cents: 1800, bag_count: 3, scheduled_for: "2026-12-11T17:00:00Z", stripe_payment_method_id: "pm_visa", payment_status: "payment_needed", counted_at: "2026-12-10T00:00:00Z", paid: false };
  beforeEach(() => invoke.mockReset());

  it("card list fails -> no banner (null), no crash, no sample card", async () => {
    mockOrders(row);
    invoke.mockRejectedValue(new Error("offline"));
    expect(await fetchUnpaidCharge()).toBeNull();
  });
  it("card list ok but the card was removed -> null", async () => {
    mockOrders(row);
    invoke.mockResolvedValue({ data: { ok: true, cards: [mc] }, error: null });
    expect(await fetchUnpaidCharge()).toBeNull();
  });
  it("card list ok and card present -> charge with brand and last4 from Stripe", async () => {
    mockOrders(row);
    invoke.mockResolvedValue({ data: { ok: true, cards: [visa, mc] }, error: null });
    const c = await fetchUnpaidCharge();
    expect(c).toMatchObject({ orderId: "o1", amountCents: 1800, brand: "Visa", last4: "1881" });
  });
});
