// PR #41 QA tests. Copy to apps/consumer/__tests__/pr41.qa.test.tsx and run: cd apps/consumer && npx jest pr41.qa
// Tests named "TODO P41-n" assert the CORRECT behavior and are expected to fail on 5f2dbd1 until fixed.
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { ChargeAttention } from "../src/components/PaymentNeeded";
import { useChargeAttention } from "../src/hooks/useChargeAttention";
import { loadUnpaidCharge, readHeldOrder } from "../src/data/repo";
import { fixUnpaidCharge, verifyLaundryCard } from "../src/lib/payments";
import {
  countedChargeStatus,
  laundryActivitySubtitle,
  mapUnpaidChargeRow,
  orderPaymentStatusCopy,
  receiptAttentionCopy,
  unpaidChargeKind,
  type UnpaidCharge,
} from "../src/data/unpaidCharge";
import { supabase } from "@/lib/supabase";

jest.mock("expo-router", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return { useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) };
});
jest.mock("../src/data/repo", () => ({
  loadUnpaidCharge: jest.fn(),
  readHeldOrder: jest.fn(),
}));
jest.mock("../src/lib/payments", () => {
  const actual = jest.requireActual("../src/lib/payments") as typeof import("../src/lib/payments");
  return { ...actual, verifyLaundryCard: jest.fn(), fixUnpaidCharge: jest.fn() };
});

const ORDER = "11111111-1111-4111-8111-111111111111";
const SECRET = "pi_3Qa_secret_PR41_do_not_log";
const base: UnpaidCharge = {
  kind: "authentication_required", orderId: ORDER, amountCents: 1800, bagCount: 3, scheduledFor: "2026-12-15T16:00:00Z",
  brand: "Visa", last4: "4242", blockBooking: false,
};
const load = loadUnpaidCharge as jest.Mock;
const read = readHeldOrder as jest.Mock;
const verify = verifyLaundryCard as jest.Mock;
const fix = fixUnpaidCharge as jest.Mock;
const tick = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  load.mockReset();
  read.mockReset();
  read.mockResolvedValue({ status: "unknown" });
  verify.mockReset();
  fix.mockReset();
});

describe("2 rendering: only authentication_required shows Verify", () => {
  const noop = { onVerify: jest.fn(), onUpdateCard: jest.fn(), onRetry: jest.fn() };
  it("payment_needed shows the Update card banner and no Verify banner", async () => {
    const v = await render(<ChargeAttention load="ready" charge={{ ...base, kind: "payment_needed" }} {...noop} />);
    expect(v.queryByTestId("verify-card-banner")).toBeNull();
    expect(v.queryByTestId("verify-card-action")).toBeNull();
    expect(v.queryByText("Verify your card")).toBeNull();
  });
  it("authentication_required shows Verify and no Update card banner", async () => {
    const v = await render(<ChargeAttention load="ready" charge={base} {...noop} />);
    expect(v.getByTestId("verify-card-banner")).toBeOnTheScreen();
    expect(v.queryByText(/Update card/i)).toBeNull();
  });
  it.each(["charged", "method_saved", "failed", "unpaid", "charging", null, undefined])("status %s never maps to a banner", (status) => {
    expect(unpaidChargeKind(status)).toBeNull();
    expect(orderPaymentStatusCopy(status as string)).toBeNull();
    expect(mapUnpaidChargeRow({ id: ORDER, amount_cents: 1800, bag_count: 3, scheduled_for: "x", counted_at: "x", stripe_payment_method_id: "pm", payment_status: status, paid: false }, { brand: "Visa", last4: "4242" }, false)).toBeNull();
  });
  it("a paid order in authentication_required (webhook race) shows no banner", () => {
    expect(mapUnpaidChargeRow({ id: ORDER, amount_cents: 1800, bag_count: 3, scheduled_for: "x", counted_at: "x", stripe_payment_method_id: "pm", payment_status: "authentication_required", paid: true }, { brand: "Visa", last4: "4242" }, false)).toBeNull();
  });
  it("3DS never blocks booking even when the config flag is on", () => {
    const c = mapUnpaidChargeRow({ id: ORDER, amount_cents: 1800, bag_count: 3, scheduled_for: "x", counted_at: "x", stripe_payment_method_id: "pm", payment_status: "authentication_required", paid: false }, { brand: "Visa", last4: "4242" }, true);
    expect(c?.blockBooking).toBe(false);
  });
});

describe("status copy: Activity, receipt, Track", () => {
  it("Activity subtitle: 3DS says Verify your card, never billed after count", () => {
    const s = laundryActivitySubtitle({ bagCount: 2, activityStatus: "completed" as never, counted: true, paymentStatus: "authentication_required" });
    expect(s).toBe("2 bags · Delivered · Verify your card");
  });
  it("Activity subtitle: payment_needed, charged and failed keep their old wording (no Verify)", () => {
    for (const ps of ["payment_needed", "charged", "failed", null]) {
      expect(laundryActivitySubtitle({ bagCount: 1, activityStatus: "completed" as never, counted: ps === "charged", paymentStatus: ps })).not.toMatch(/Verify/);
    }
    expect(laundryActivitySubtitle({ bagCount: 1, activityStatus: "upcoming" as never, counted: false, paymentStatus: "unpaid" })).toBe("1 bag · Scheduled · billed after count");
  });
  it("Activity: a 3DS order that has not been counted yet still says Verify (uncounted 3DS cannot happen server-side)", () => {
    expect(laundryActivitySubtitle({ bagCount: 1, activityStatus: "in_progress" as never, counted: false, paymentStatus: "authentication_required" })).toMatch(/Verify your card/);
  });
  it("Track line and receipt copy differ by kind", () => {
    expect(countedChargeStatus("authentication_required", 1)).toBe("Counted 1 bag · Verify your card · View receipt");
    expect(countedChargeStatus("payment_needed", 2)).toBe("Counted 2 bags · payment needed · View receipt");
    expect(receiptAttentionCopy(base)).toMatch(/bank needs to verify/);
    expect(receiptAttentionCopy(base)).not.toMatch(/retry automatically/);
    expect(receiptAttentionCopy({ ...base, kind: "payment_needed" })).toMatch(/retry automatically/);
  });
  it("the receipt for 3DS must not promise an automatic retry (server skips 3DS in the retry cron: B-231)", () => {
    expect(receiptAttentionCopy(base)).not.toMatch(/automatic/i);
  });
});

describe("4 tap guard and 5 fallbacks (hook)", () => {
  async function mount(charge: UnpaidCharge | null = base) {
    load.mockResolvedValue(charge ? { status: "charge", charge } : { status: "empty" });
    const hook = await renderHook(() => useChargeAttention(ORDER));
    await tick();
    await waitFor(() => expect(hook.result.current.load).toBe("ready"));
    return hook;
  }

  it("two taps in separate events start one verification", async () => {
    verify.mockReturnValue(new Promise(() => {}));
    const h = await mount();
    await act(async () => { void h.result.current.onVerify(); });
    await act(async () => { void h.result.current.onVerify(); });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(h.result.current.busy).toBe(true);
  });

  it("TODO P41-4: two taps in the same frame (before React re-renders) start one verification", async () => {
    verify.mockReturnValue(new Promise(() => {}));
    const h = await mount();
    await act(async () => { void h.result.current.onVerify(); void h.result.current.onVerify(); });
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("Update card and Verify cannot run together", async () => {
    verify.mockReturnValue(new Promise(() => {}));
    fix.mockReturnValue(new Promise(() => {}));
    const h = await mount();
    await act(async () => { void h.result.current.onVerify(); });
    await act(async () => { void h.result.current.onUpdateCard(); });
    expect(fix).not.toHaveBeenCalled();
  });

  it("Verify does nothing for a payment_needed charge", async () => {
    const h = await mount({ ...base, kind: "payment_needed" });
    await act(async () => { await h.result.current.onVerify(); });
    expect(verify).not.toHaveBeenCalled();
  });

  it("success: calls retry by order id only, reloads the order, hides the banner, toasts", async () => {
    verify.mockResolvedValue({ ok: true, message: "Card verified. We'll finish this charge." });
    const h = await mount();
    load.mockClear();
    await act(async () => { await h.result.current.onVerify(); });
    expect(verify).toHaveBeenCalledWith({ orderId: ORDER });
    expect(load).toHaveBeenCalledTimes(1);               // refresh after success
    expect(h.result.current.charge).toBeNull();          // hidden although the reload still says authentication_required
    expect(h.result.current.toast).toMatch(/verified/i);
    expect(h.result.current.busy).toBe(false);
  });

  it("TODO P41-2: after success the banner must not come back on the next focus while the webhook is still pending", async () => {
    verify.mockResolvedValue({ ok: true, message: "ok" });
    const h = await mount();
    await act(async () => { await h.result.current.onVerify(); });
    await act(async () => { await h.result.current.refresh(); });  // what useFocusEffect does when the user comes back
    expect(h.result.current.charge).toBeNull();
  });

  it("cancel: banner stays, message set, busy cleared, no reload", async () => {
    verify.mockResolvedValue({ ok: false, reason: "canceled", message: "Verification was canceled. Your card still needs a check." });
    const h = await mount();
    load.mockClear();
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.charge?.orderId).toBe(ORDER);
    expect(h.result.current.message).toMatch(/canceled/);
    expect(h.result.current.busy).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("failure and network: banner stays with the message; a second tap is allowed", async () => {
    verify.mockResolvedValueOnce({ ok: false, reason: "failed", message: "Card was declined" }).mockResolvedValueOnce({ ok: false, reason: "network", message: "x" });
    const h = await mount();
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.message).toBe("Card was declined");
    await act(async () => { await h.result.current.onVerify(); });
    expect(verify).toHaveBeenCalledTimes(2);
    expect(h.result.current.message).toMatch(/couldn't confirm this charge/i);
    expect(h.result.current.charge).not.toBeNull();
  });

  it("no secret and retry 409: opens Update card once; failure keeps the banner with the server message", async () => {
    verify.mockResolvedValue({ ok: false, reason: "needs_card", message: "x" });
    fix.mockResolvedValue({ ok: false, message: "This order is not waiting on a card." });
    const h = await mount(base);
    await act(async () => { await h.result.current.onVerify(); });
    expect(fix).toHaveBeenCalledTimes(1);
    expect(fix).toHaveBeenCalledWith(ORDER);
    expect(h.result.current.charge).not.toBeNull();
    expect(h.result.current.message).toBe("This order is not waiting on a card.");
    expect(h.result.current.busy).toBe(false);
  });

  it("no secret and Update card succeeds: hides the banner and reloads", async () => {
    verify.mockResolvedValue({ ok: false, reason: "needs_card", message: "x" });
    fix.mockResolvedValue({ ok: true, message: "Card updated." });
    const h = await mount(base);
    load.mockClear();
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.charge).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("Update card cancel is shown as a cancel, not an error", async () => {
    verify.mockResolvedValue({ ok: false, reason: "needs_card", message: "x" });
    fix.mockResolvedValue({ ok: false, message: "Card save canceled." });
    const h = await mount(base);
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.message).toMatch(/canceled/i);
  });
});

describe("5 real retry contract through verifyLaundryCard (supabase.functions.invoke mocked)", () => {
  const { verifyLaundryCard: real } = jest.requireActual("../src/lib/payments") as typeof import("../src/lib/payments");
  const invoke = supabase.functions.invoke as jest.Mock;
  const http = (status: number, body: unknown) => ({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status, json: async () => body } } });
  beforeEach(() => { invoke.mockReset(); (jest.requireMock("@stripe/stripe-react-native") as { handleNextAction?: jest.Mock }).handleNextAction = jest.fn(async () => ({ paymentIntent: { status: "Succeeded" } })); });

  it("409 'not waiting on a card' means the order moved on, never opens Update card or the bank sheet", async () => {
    invoke.mockResolvedValue(http(409, { ok: false, message: "This order is not waiting on a card." }));
    const r = await real({ orderId: ORDER });
    expect(r).toMatchObject({ ok: false, reason: "moved" });
    expect((jest.requireMock("@stripe/stripe-react-native") as { handleNextAction: jest.Mock }).handleNextAction).not.toHaveBeenCalled();
  });
  it("404 (function missing) is a network message; 500 falls to Update card; neither is a success", async () => {
    invoke.mockResolvedValue(http(404, { ok: false, message: "x" }));
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "network" });
    invoke.mockResolvedValue(http(500, { ok: false, message: "x" }));
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "needs_card" });
  });
  it("402 with a clientSecret runs handleNextAction with exactly that secret", async () => {
    invoke.mockResolvedValue(http(402, { ok: false, code: "authentication_required", clientSecret: SECRET }));
    const r = await real({ orderId: ORDER });
    expect(r.ok).toBe(true);
    expect((jest.requireMock("@stripe/stripe-react-native") as { handleNextAction: jest.Mock }).handleNextAction).toHaveBeenCalledWith(SECRET, "rapidual://stripe-redirect");
  });
  it("200 ok:true (already charged or settled) counts as verified without opening the sheet", async () => {
    invoke.mockResolvedValue({ data: { ok: true, alreadyCharged: true }, error: null });
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: true });
  });
  it("retry is called with { orderId } only, never cardUpdated (a verify tap must not claim the card changed)", async () => {
    invoke.mockResolvedValue(http(402, { ok: false, code: "authentication_required", clientSecret: SECRET }));
    await real({ orderId: ORDER });
    expect(invoke).toHaveBeenCalledWith("stripe-retry-laundry", { body: { orderId: ORDER } });
  });
  const sheet = () => jest.requireMock("@stripe/stripe-react-native") as { handleNextAction: jest.Mock };
  it("handleNextAction returning RequiresPaymentMethod or RequiresAction is a failure, not a success", async () => {
    for (const status of ["RequiresPaymentMethod", "RequiresAction", "Canceled", undefined]) {
      invoke.mockResolvedValue(http(402, { ok: false, code: "authentication_required", clientSecret: SECRET }));
      sheet().handleNextAction = jest.fn(async () => ({ paymentIntent: { status } }));
      expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "failed" });
    }
  });
  it("a thrown native error is a failure in our own words, and Stripe's Canceled code is a cancel", async () => {
    invoke.mockResolvedValue(http(402, { ok: false, code: "authentication_required", clientSecret: SECRET }));
    sheet().handleNextAction = jest.fn(async () => { throw new Error("native boom"); });
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "failed", message: expect.not.stringMatching(/native boom/) });
    sheet().handleNextAction = jest.fn(async () => ({ error: { code: "Canceled", message: "x" } }));
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "canceled" });
  });
  it("HTTP 200 { ok:true, code:'authentication_required', clientSecret } runs the sheet (Backend's stated contract)", async () => {
    invoke.mockResolvedValue({ data: { ok: true, code: "authentication_required", clientSecret: SECRET, paymentIntentId: "pi_1" }, error: null });
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: true });
    expect(sheet().handleNextAction).toHaveBeenCalledWith(SECRET, "rapidual://stripe-redirect");
  });
  it("HTTP 200 { ok:true, code:'authentication_required' } with NO secret does not claim success; falls to Update card", async () => {
    invoke.mockResolvedValue({ data: { ok: true, code: "authentication_required", clientSecret: null }, error: null });
    expect(await real({ orderId: ORDER })).toMatchObject({ ok: false, reason: "needs_card" });
    expect(sheet().handleNextAction).not.toHaveBeenCalled();
  });
  it("TODO P41-5: HTTP 200 { ok:true, pending:true } (PaymentIntent still processing) is not announced as 'Card verified'", async () => {
    invoke.mockResolvedValue({ data: { ok: true, pending: true, paymentIntentId: "pi_1" }, error: null });
    const r = await real({ orderId: ORDER });
    expect(r.ok && /verified/i.test(r.message)).toBe(false);
  });
});

describe("3 the client secret is never logged or put in copy (real verifyLaundryCard path)", () => {
  it("a secret from retry reaches only the native sheet; console and rendered text never contain it", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    const real = (jest.requireActual("../src/lib/payments") as typeof import("../src/lib/payments")).verifyLaundryCard;
    const stripe = jest.requireMock("@stripe/stripe-react-native") as { handleNextAction: jest.Mock };
    const outcomes = [{ error: { code: "Canceled", message: "canceled" } }, { error: { message: "Card was declined" } }, { paymentIntent: { status: "Succeeded" } }];
    const results = [];
    for (const o of outcomes) {
      (supabase.functions.invoke as jest.Mock).mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status: 402, json: async () => ({ ok: false, code: "authentication_required", clientSecret: SECRET }) } } });
      stripe.handleNextAction = jest.fn(async () => o);
      results.push(await real({ orderId: ORDER }));
      expect(stripe.handleNextAction).toHaveBeenCalledWith(SECRET, "rapidual://stripe-redirect"); // control: the sheet does get it
    }
    expect(JSON.stringify(results)).not.toContain(SECRET);
    const view = await render(<ChargeAttention load="ready" charge={base} message={(results[1] as { message: string }).message} onVerify={jest.fn()} onUpdateCard={jest.fn()} onRetry={jest.fn()} />);
    expect(JSON.stringify(view.toJSON())).not.toContain(SECRET);
    for (const s of spies) { expect(JSON.stringify(s.mock.calls)).not.toContain(SECRET); s.mockRestore(); }
  });
});

describe("3b (old) hook-level log check", () => {
  it("no console output and no UI text contains the secret across success, cancel and failure", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    verify.mockResolvedValueOnce({ ok: false, reason: "canceled", message: "Verification was canceled. Your card still needs a check." })
      .mockResolvedValueOnce({ ok: false, reason: "failed", message: "Card was declined" })
      .mockResolvedValueOnce({ ok: true, message: "ok" });
    load.mockResolvedValue({ status: "charge", charge: base });
    const h = await renderHook(() => useChargeAttention(ORDER));
    await tick();
    for (let i = 0; i < 3; i++) await act(async () => { await h.result.current.onVerify(); });
    const view = await render(<ChargeAttention load="ready" charge={base} message={h.result.current.message} toast={h.result.current.toast} onVerify={jest.fn()} onUpdateCard={jest.fn()} onRetry={jest.fn()} />);
    expect(JSON.stringify(view.toJSON())).not.toContain(SECRET);
    for (const s of spies) { expect(JSON.stringify(s.mock.calls)).not.toContain(SECRET); s.mockRestore(); }
  });
});

describe("3 the order query never asks for client_secret (bf91d23)", () => {
  it("source: no client_secret column read anywhere in the consumer app", () => {
    const { execSync } = require("node:child_process") as typeof import("node:child_process");
    const out = execSync("grep -rniE \"client_secret|clientSecretFromRow|missingClientSecretColumn\" src app --include=*.ts --include=*.tsx || true", { cwd: __dirname + "/.." }).toString();
    expect(out.replace(/\n/g, " ")).not.toMatch(/\.select\(|client_secret/i);
  });
});
