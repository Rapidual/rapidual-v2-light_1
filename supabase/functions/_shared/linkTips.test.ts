import { describe, expect, it } from "vitest";
import { checkTip, payTip, writeDown, type Charge, type Reserved, type Settled, type StripeSaid, type TipDeps } from "./linkTips.ts";

const A = "a1400000-0000-4000-8000-000000000001", TIP = "b1400000-0000-4000-8000-000000000001", CARD = "ctoken_local123456";
const pi = (status: string, more: Partial<StripeSaid> = {}): StripeSaid => ({ id: "pi_one", status, amount: 400, clientSecret: "pi_one_secret_x", ...more });
const STATUS: Record<string, string> = { succeeded: "paid", processing: "processing", requires_action: "action", requires_payment_method: "failed", failed: "failed", canceled: "failed" };

/** Answers what it's told to, and remembers what it was asked. */
function world(over: { reserve?: Reserved[]; charge?: Charge; settle?: (status: string) => Settled; retrieve?: StripeSaid | null; cancel?: StripeSaid | null; refund?: number | null; row?: Awaited<ReturnType<TipDeps["toCheck"]>> } = {}) {
  const did: string[] = [], queue = [...(over.reserve ?? [{ code: "create", tip_id: TIP, cents: 400, intent: null, confirmation: CARD }])];
  const deps: TipDeps = {
    reserve: async (i) => { did.push(`reserve ${i.cents} ${i.attempt === A}`); return queue.length > 1 ? queue.shift()! : queue[0]!; },
    settle: async (i) => { did.push(`settle ${i.status}`); return over.settle?.(i.status) ?? { code: STATUS[i.status]!, tip_id: TIP, cents: 400, paid_at: "2027-01-05T20:00:00Z", ref: "B1400000" }; },
    toCheck: async () => over.row === undefined ? { tip_id: TIP, status: "action", intent: "pi_one", cents: 400, confirmation: CARD } : over.row,
    refunded: async (id, cents) => { did.push(`went back ${id} ${cents}`); return true; },
    charge: async (i) => { did.push(`charge ${i.tip} ${i.cents} ${i.confirmation}`); return over.charge ?? { intent: pi("succeeded") }; },
    retrieve: async () => { did.push("retrieve"); return over.retrieve === undefined ? pi("succeeded") : over.retrieve; },
    cancel: async () => { did.push("cancel"); return over.cancel === undefined ? pi("canceled") : over.cancel; },
    refund: async (id, tip) => { did.push(`refund ${id} ${tip}`); return over.refund === undefined ? 400 : over.refund; },
  };
  const pay = (body: Record<string, unknown> = {}) => payTip(deps, { tokenHash: "h", ipHash: "i", body: { amountCents: 400, attemptId: A, confirmationToken: CARD, ...body } });
  return { deps, did, pay, check: (tipId: unknown = TIP) => checkTip(deps, { tokenHash: "h", body: { tipId } }) };
}

describe("paying a tip from a link", () => {
  it("charges once, writes it down, and gives a receipt", async () => {
    const w = world(), r = await w.pay();
    expect(r).toEqual({ status: 200, body: { ok: true, tip: { state: "paid", tipId: TIP, amountCents: 400, paidAt: "2027-01-05T20:00:00Z", ref: "B1400000" } } });
    expect(w.did).toEqual(["reserve 400 true", `charge ${TIP} 400 ${CARD}`, "settle succeeded"]);
  });
  it("ignores an order or a driver the page names, and stops a bad amount or card before anything else", async () => {
    const w = world();
    expect((await w.pay({ orderId: "x", driverId: "y", driver_id: "z" })).status).toBe(200);
    expect(JSON.stringify(w.did)).not.toMatch(/"x"|"y"|"z"/);
    for (const bad of [{ amountCents: 99 }, { amountCents: 10_001 }, { amountCents: "400" }, { amountCents: 4.5 }]) { const x = world(); expect((await x.pay(bad)).body.code).toBe("amount"); expect(x.did).toEqual([]); }
    for (const bad of [{ attemptId: "1" }, { confirmationToken: "pm_123456" }, { confirmationToken: undefined }]) { const x = world(); expect((await x.pay(bad)).body.code).toBe("invalid"); expect(x.did).toEqual([]); }
  });
  it("says why, when it's something they can fix, and not when it isn't", async () => {
    expect((await world({ charge: { intent: pi("requires_payment_method"), code: "insufficient_funds" } }).pay()).body).toMatchObject({ code: "insufficient_funds" });
    expect((await world({ charge: { declined: "stolen_card" } }).pay()).body).toMatchObject({ code: "declined", message: expect.not.stringContaining("stolen") });
  });
  it("hands over the bank's check, and settles after it", async () => {
    const w = world({ charge: { intent: pi("requires_action") } }), r = await w.pay();
    expect(r).toMatchObject({ status: 402, body: { code: "authentication_required", clientSecret: "pi_one_secret_x", tipId: TIP } });
    expect((await world().check()).body).toMatchObject({ ok: true, tip: { state: "paid", amountCents: 400 } });
    expect((await world({ retrieve: pi("requires_payment_method") }).check()).body).toMatchObject({ code: "declined" });
  });
  it("never says it failed when it doesn't know", async () => {
    const r = await world({ charge: { unknown: true } }).pay();
    expect(r).toMatchObject({ status: 503, body: { code: "unknown", tipId: TIP } });
    // The second look uses the same key, so it finds the first charge.
    const w = world({ row: { tip_id: TIP, status: "new", intent: null, cents: 400, confirmation: CARD } });
    expect((await w.check()).body.ok).toBe(true);
    expect(w.did[0]).toBe(`charge ${TIP} 400 ${CARD}`);
    expect((await world({ retrieve: null }).check()).body.code).toBe("unknown");
  });
  it("finishes one that was left hanging before it starts another", async () => {
    const old: Reserved = { code: "look", tip_id: TIP, cents: 400, intent: "pi_one", confirmation: CARD };
    const left = world({ reserve: [old, { code: "create", tip_id: A, cents: 400, intent: null, confirmation: CARD }], retrieve: pi("requires_action") });
    expect((await left.pay()).body.ok).toBe(true);
    expect(left.did.slice(1, 4)).toEqual(["retrieve", "cancel", "settle canceled"]);
    // It had gone through after all.
    const done = world({ reserve: [old, { code: "paid", mine: true }] });
    expect((await done.pay()).body.code).toBe("already");
    expect(done.did.some((d) => d.startsWith("charge"))).toBe(false);
    // Stripe won't say. Then nobody pays twice while we wait.
    const stuck = world({ reserve: [old], retrieve: null });
    expect((await stuck.pay()).body.code).toBe("busy");
  });
  it("gives back a second one that got through", async () => {
    const w = world({ settle: () => ({ code: "refund", tip_id: TIP, intent: "pi_one" }) }), r = await w.pay();
    expect(r.body).toMatchObject({ code: "already", message: expect.stringContaining("wasn't charged") });
    expect(w.did.slice(-2)).toEqual([`refund pi_one ${TIP}`, "went back pi_one 400"]);
    await expect(writeDown(world({ settle: () => ({ code: "refund", tip_id: TIP }), refund: null }).deps, TIP, pi("succeeded"))).rejects.toThrow("has to go back");
  });
  it("passes on every no from the database", async () => {
    for (const [code, status, said] of [["busy", 409, "busy"], ["limit", 429, "limit"], ["closed", 409, "closed"], ["expired", 410, "expired"], ["amount", 400, "amount"], ["invalid", 400, "invalid"], ["failed", 402, "declined"], ["paid", 409, "already"], ["anything else", 400, "invalid"]] as const) {
      const w = world({ reserve: [{ code }] }), r = await w.pay();
      expect([r.status, r.body.code]).toEqual([status, said]);
      expect(w.did).toHaveLength(1);
    }
    expect((await world({ row: null }).check()).status).toBe(404);
    expect((await world().check("nope")).status).toBe(400);
  });
});
