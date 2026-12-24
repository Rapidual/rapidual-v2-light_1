import { describe, expect, it } from "vitest";
import { collectForJob, settleEndedHold, type JobIntent, type JobLedger, type JobStripe, type NextCharge } from "./jobCharge.ts";

/** A small Stripe: it remembers keys, moves money once, and can lose an answer after doing the work. */
function fakeStripe(opts: { hold?: string; decline?: string | null; dropAfter?: string } = {}) {
  const intents = new Map<string, JobIntent>([["pi_hold", { id: "pi_hold", status: opts.hold ?? "requires_capture", amount: 2799, amountReceived: 0, errorCode: null }]]);
  const keys = new Map<string, string>();
  const calls: string[] = [];
  let taken = 0;
  let drop = opts.dropAfter;
  const answer = (name: string, id: string) => {
    if (drop === name) { drop = undefined; throw new Error("connection lost"); }
    return { ...intents.get(id)! };
  };
  const once = (name: string, key: string, id: string, work: () => void) => {
    calls.push(`${name} ${key}`);
    if (!keys.has(key)) { keys.set(key, id); work(); }
    return answer(name, id);
  };
  const stripe: JobStripe = {
    async retrieve(id) { return { ...intents.get(id)! }; },
    async capture(id, cents, key) {
      return once("capture", key, id, () => { const i = intents.get(id)!; i.status = "succeeded"; i.amountReceived = cents; taken += cents; });
    },
    async cancel(id, key) { return once("cancel", key, id, () => { intents.get(id)!.status = "canceled"; }); },
    async create(input, key) {
      const id = keys.get(key) ?? `pi_${intents.size}`;
      return once("create", key, id, () => { intents.set(id, { id, status: "requires_confirmation", amount: input.cents, amountReceived: 0, errorCode: null }); });
    },
    async confirm(id, _method, key) {
      return once("confirm", key, id, () => {
        const i = intents.get(id)!;
        if (opts.decline) { i.status = opts.decline === "authentication_required" ? "requires_action" : "requires_payment_method"; i.errorCode = opts.decline; } else { i.status = "succeeded"; i.amountReceived = i.amount; taken += i.amount; }
      });
    },
  };
  return { stripe, calls, taken: () => taken };
}

/** The same rule as next_job_charge(): due = total - taken. The SQL tests check the real one. */
function fakeLedger(holdCents: number, tripCents: number, first: { bags: number; bagCents: number }) {
  const rows: { id: string; kind: string; status: string; cents: number; got: number; intent: string | null }[] = [{ id: "c_hold", kind: "hold", status: "held", cents: holdCents, got: 0, intent: "pi_hold" }];
  let total = first.bagCents + tripCents;
  let bags = first.bags;
  const log: string[] = [];
  const got = () => rows.reduce((sum, r) => sum + r.got, 0);
  const ledger: JobLedger = {
    async next(count): Promise<NextCharge> {
      if (count) { total = count.bagCents + tripCents; bags = count.bags; }
      if (total < got()) return { action: "refund_first", taken_cents: got(), bag_count: bags };
      const hold = rows[0]!;
      if (hold.status === "held") return { action: "capture", charge_id: hold.id, intent_id: "pi_hold", amount_cents: Math.min(total, hold.cents), job_id: "job" };
      if (got() >= total) return { action: "done", amount_cents: total, bag_count: bags };
      let open = rows.find((r) => r.kind === "difference" && r.status === "new");
      if (open && open.cents !== total - got()) return { action: "cancel_first", charge_id: open.id, intent_id: open.intent! };
      if (!open) { open = { id: `c_${rows.length}`, kind: "difference", status: "new", cents: total - got(), got: 0, intent: null }; rows.push(open); }
      return { action: "charge", charge_id: open.id, intent_id: open.intent, amount_cents: open.cents, job_id: "job", user_id: "u", method_id: "pm" };
    },
    async attach(id, intent) { rows.find((r) => r.id === id)!.intent = intent; },
    async captured(intent, cents) { const r = rows.find((x) => x.intent === intent)!; r.status = "captured"; r.got = cents; },
    async released(id, reason) { rows.find((r) => r.id === id)!.status = "released"; log.push(reason); },
    async failed(id, reason) { rows.find((r) => r.id === id)!.status = "failed"; log.push(reason); },
    async customerId() { return "cus"; },
  };
  return { ledger, log };
}

const TWO = { bags: 2, bagCents: 1300, perBag: 6.5 };
const count = (bags: number, bagCents: number) => ({ bags, bagCents, perBag: bagCents / bags / 100 });

describe("after WashHQ counts", () => {
  it("takes the hold when the count matches", async () => {
    const s = fakeStripe();
    expect(await collectForJob("o", TWO, s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toEqual({ outcome: "paid", amountCents: 2799, bagCount: 2 });
    expect(s.taken()).toBe(2799);
    expect(s.calls).toEqual(["capture capture:job"]);
  });

  it("takes less for fewer bags, and charges nothing else", async () => {
    const s = fakeStripe();
    expect(await collectForJob("o", count(1, 700), s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toMatchObject({ outcome: "paid", amountCents: 2199 });
    expect(s.taken()).toBe(2199);
  });

  it("takes the hold and only the difference for more bags", async () => {
    const s = fakeStripe();
    expect(await collectForJob("o", count(3, 1800), s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toMatchObject({ outcome: "paid", amountCents: 3299 });
    expect(s.taken()).toBe(3299);
    expect(s.calls).toEqual(["capture capture:job", "create difference:c_1", "confirm confirm:c_1"]);
  });

  it.each(["card_declined", "authentication_required"])("keeps the hold and asks for the rest when the second charge fails: %s", async (decline) => {
    const s = fakeStripe({ decline });
    expect(await collectForJob("o", count(3, 1800), s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toEqual({ outcome: "payment_needed", dueCents: 500, reason: decline });
    expect(s.taken()).toBe(2799);
    expect(s.calls.at(-1)).toBe("cancel cancel:c_1");
  });

  it("charges the saved card for all of it when the hold has run out", async () => {
    const s = fakeStripe({ hold: "canceled" });
    const l = fakeLedger(2799, 1499, TWO);
    expect(await collectForJob("o", TWO, s.stripe, l.ledger)).toMatchObject({ outcome: "paid", amountCents: 2799 });
    expect(s.taken()).toBe(2799);
    expect(l.log).toEqual(["the hold ran out"]);
  });

  it.each(["capture", "create", "confirm"])("never charges twice when the answer to %s is lost", async (dropAfter) => {
    const s = fakeStripe({ dropAfter });
    const { ledger } = fakeLedger(2799, 1499, TWO);
    await expect(collectForJob("o", count(3, 1800), s.stripe, ledger)).rejects.toThrow("connection lost");
    expect(await collectForJob("o", count(3, 1800), s.stripe, ledger)).toMatchObject({ outcome: "paid", amountCents: 3299 });
    expect(await collectForJob("o", null, s.stripe, ledger)).toMatchObject({ outcome: "paid" });
    expect(s.taken()).toBe(3299);
  });

  it("lets a wrong high count be corrected after the second charge failed", async () => {
    const s = fakeStripe({ decline: "card_declined" });
    const { ledger } = fakeLedger(2799, 1499, TWO);
    await collectForJob("o", count(3, 1800), s.stripe, ledger);
    expect(await collectForJob("o", TWO, s.stripe, ledger)).toMatchObject({ outcome: "paid", amountCents: 2799 });
    expect(s.taken()).toBe(2799);
  });

  it("asks for a refund by hand when a recount is lower than what was taken", async () => {
    const s = fakeStripe();
    const { ledger } = fakeLedger(2799, 1499, TWO);
    await collectForJob("o", TWO, s.stripe, ledger);
    expect(await collectForJob("o", count(1, 700), s.stripe, ledger)).toEqual({ outcome: "refund_first", takenCents: 2799, bagCount: 1 });
  });
});

describe("a pickup that ended", () => {
  const hold = (feeCents: number) => ({ chargeId: "c_hold", jobId: "job", intentId: "pi_hold", feeCents });

  it("keeps the fee and gives back the rest", async () => {
    const s = fakeStripe();
    expect(await settleEndedHold(hold(600), s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toBe("fee");
    expect(s.taken()).toBe(600);
    expect(s.calls).toEqual(["capture cancel-fee:job"]);
  });

  it("gives it all back when there's no fee, once", async () => {
    const s = fakeStripe();
    const { ledger } = fakeLedger(2799, 1499, TWO);
    expect(await settleEndedHold(hold(0), s.stripe, ledger)).toBe("released");
    expect(await settleEndedHold(hold(0), s.stripe, ledger)).toBe("released");
    expect(s.taken()).toBe(0);
    expect(s.calls).toEqual(["cancel release:job"]);
  });

  it("takes nothing when the customer never confirmed the hold", async () => {
    const s = fakeStripe({ hold: "requires_payment_method" });
    expect(await settleEndedHold(hold(600), s.stripe, fakeLedger(2799, 1499, TWO).ledger)).toBe("released");
    expect(s.taken()).toBe(0);
  });
});
