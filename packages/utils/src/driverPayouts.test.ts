import { describe, expect, it, vi } from "vitest";
import { accountState, runPayouts, type DuePayout, type PayoutDeps, type TransferAnswer } from "./driverPayouts";

const due = (n: number): DuePayout => ({ payout_id: `p${n}`, account: `acct_${n}`, cents: 1000 * n, attempt: 1 });
const send = () => vi.fn(async (p: DuePayout, _key: string): Promise<TransferAnswer> => ({ ok: true, id: `tr_${p.payout_id}` }));
const make = (payouts: DuePayout[], over: Partial<PayoutDeps> & { transfer?: ReturnType<typeof send> } = {}) => {
  const deps = {
    accounts: vi.fn(async () => payouts.map((p) => ({ driver_id: `d-${p.payout_id}`, account: p.account }))),
    look: vi.fn(async () => ({ ready: true, needsInfo: false })),
    saveAccount: vi.fn(async () => undefined),
    claim: vi.fn(async () => payouts),
    find: vi.fn(async (): Promise<TransferAnswer | null> => null),
    transfer: over.transfer ?? send(),
    finish: vi.fn(async () => undefined),
  };
  return { ...deps, ...over, transfer: deps.transfer, finish: deps.finish, saveAccount: over.saveAccount ?? deps.saveAccount };
};

describe("a payout run", () => {
  it("checks each account with Stripe before it claims anything", async () => {
    const order: string[] = [];
    const deps = make([due(1)], { saveAccount: async () => { order.push("account"); }, claim: async () => { order.push("claim"); return []; } });
    await runPayouts(deps);
    expect(order).toEqual(["account", "claim"]);
  });
  it("sends each one once, with a key for this try", async () => {
    const deps = make([due(1), due(2)]);
    expect(await runPayouts(deps)).toEqual({ sent: 2, failed: 0, unknown: 0 });
    expect(deps.transfer.mock.calls.map((c) => c[1])).toEqual(["driver-payout:p1:1", "driver-payout:p2:1"]);
    expect(deps.finish).toHaveBeenCalledWith(due(2), "tr_p2", null);
  });
  it("finds the one an earlier run sent, and doesn't send another", async () => {
    const deps = make([due(1)], { find: async () => ({ ok: true, id: "tr_old" }) });
    expect(await runPayouts(deps)).toMatchObject({ sent: 1 });
    expect(deps.transfer).not.toHaveBeenCalled();
    expect(deps.finish).toHaveBeenCalledWith(due(1), "tr_old", null);
  });
  it("one driver's trouble doesn't stop the rest", async () => {
    const answers: TransferAnswer[] = [{ ok: false, refused: true, message: "Insufficient funds" }, { ok: false, refused: false }, { ok: true, id: "tr_3" }];
    const deps = make([due(1), due(2), due(3)], { transfer: vi.fn(async () => answers.shift()!) });
    expect(await runPayouts(deps)).toEqual({ sent: 1, failed: 1, unknown: 1 });
    expect(deps.finish).toHaveBeenCalledTimes(2);
    expect(deps.finish).toHaveBeenCalledWith(due(1), null, "Insufficient funds");
  });
  it("leaves an account as it was when Stripe doesn't answer", async () => {
    const deps = make([due(1)], { look: async () => null });
    await runPayouts(deps);
    expect(deps.saveAccount).not.toHaveBeenCalled();
  });
});

describe("what Stripe says about an account", () => {
  it("is ready only when transfers are active and payouts are on", () => {
    expect(accountState({ payouts_enabled: true, details_submitted: true, capabilities: { transfers: "active" } })).toEqual({ ready: true, needsInfo: false });
    expect(accountState({ payouts_enabled: true, details_submitted: true, capabilities: { transfers: "pending" } }).ready).toBe(false);
    expect(accountState({ payouts_enabled: false, details_submitted: true, capabilities: { transfers: "active" } }).ready).toBe(false);
    expect(accountState({})).toEqual({ ready: false, needsInfo: true });
  });
  it("can be ready and still want something by a deadline", () => {
    expect(accountState({ payouts_enabled: true, details_submitted: true, capabilities: { transfers: "active" }, requirements: { currently_due: ["individual.id_number"] } })).toEqual({ ready: true, needsInfo: true });
  });
});
