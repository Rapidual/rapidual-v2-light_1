import { act, render, renderHook } from "@testing-library/react-native";
import { ChargeAttention } from "../src/components/PaymentNeeded";
import { useChargeAttention } from "../src/hooks/useChargeAttention";
import { loadUnpaidCharge, readHeldOrder } from "@/data/repo";
import { fixUnpaidCharge, verifyLaundryCard } from "@/lib/payments";
import { supabase } from "@/lib/supabase";
import type { UnpaidCharge } from "../src/data/unpaidCharge";

jest.mock("expo-router", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return { useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) };
});
jest.mock("@/data/repo", () => ({ loadUnpaidCharge: jest.fn(), readHeldOrder: jest.fn() }));
jest.mock("@/lib/payments", () => {
  const actual = jest.requireActual("@/lib/payments") as typeof import("@/lib/payments");
  return { ...actual, verifyLaundryCard: jest.fn(), fixUnpaidCharge: jest.fn() };
});

const ORDER = "11111111-1111-4111-8111-111111111111";
const charge: UnpaidCharge = {
  kind: "authentication_required",
  orderId: ORDER,
  amountCents: 1800,
  bagCount: 3,
  scheduledFor: "2026-12-15T16:00:00Z",
  brand: "Visa",
  last4: "4242",
  blockBooking: false,
};
const load = loadUnpaidCharge as jest.Mock;
const read = readHeldOrder as jest.Mock;
const verify = verifyLaundryCard as jest.Mock;
const fix = fixUnpaidCharge as jest.Mock;

function http(status: number, body: unknown) {
  return {
    data: null,
    error: { name: "FunctionsHttpError", message: "non-2xx", context: { status, json: async () => body } },
  };
}

describe("retry 409 and 503 do not open Update card", () => {
  const real = (jest.requireActual("@/lib/payments") as typeof import("@/lib/payments")).verifyLaundryCard;
  const invoke = supabase.functions.invoke as jest.Mock;
  const sheet = () => jest.requireMock("@stripe/stripe-react-native") as { handleNextAction: jest.Mock };

  beforeEach(() => {
    invoke.mockReset();
    sheet().handleNextAction = jest.fn(async () => ({ paymentIntent: { status: "Succeeded" } }));
  });

  it("409 verification already in progress keeps the hold and does not open a card sheet", async () => {
    invoke.mockResolvedValue(http(409, { ok: false, message: "A card verification is already in progress." }));
    const result = await real({ orderId: ORDER });
    expect(result).toMatchObject({ ok: true, pending: true, message: "Verifying your card…" });
    expect(sheet().handleNextAction).not.toHaveBeenCalled();
  });

  it("409 'not waiting on a card' means the order moved on and does not open a card sheet", async () => {
    invoke.mockResolvedValue(http(409, { ok: false, message: "This order is not waiting on a card." }));
    const result = await real({ orderId: ORDER });
    expect(result).toMatchObject({ ok: false, reason: "moved" });
    expect(sheet().handleNextAction).not.toHaveBeenCalled();
  });

  it("503 is a temporary miss with a calm retry message and no card sheet", async () => {
    invoke.mockResolvedValue(http(503, { ok: false, message: "The card verification could not be started. It is safe to retry." }));
    const result = await real({ orderId: ORDER });
    expect(result).toMatchObject({ ok: false, reason: "unavailable", message: "Couldn't reach the server, try again" });
    expect(sheet().handleNextAction).not.toHaveBeenCalled();
  });
});

describe("hook keeps verifying on 409 and stays tappable after 503", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    load.mockReset();
    read.mockReset();
    verify.mockReset();
    fix.mockReset();
    load.mockResolvedValue({ status: "charge", charge });
    read.mockResolvedValue({ status: "holding" });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  async function mount() {
    const hook = await renderHook(() => useChargeAttention(ORDER));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return hook;
  }

  it("a 409 in progress opens no card sheet and refetches on the verifying poll", async () => {
    const hook = await mount();
    verify.mockResolvedValue({ ok: true, pending: true, message: "Verifying your card…" });
    load.mockClear();
    await act(async () => { await hook.result.current.onVerify(); });
    expect(fix).not.toHaveBeenCalled();
    expect(hook.result.current.notice).toBe("Verifying your card…");
    expect(hook.result.current.charge).toBeNull();
    expect(load).toHaveBeenCalledWith(ORDER);
  });

  it("a 503 shows the calm retry message and does not open Update card", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    load.mockResolvedValue({ status: "charge", charge: { ...charge, orderId: other } });
    read.mockResolvedValue({ status: "unknown" });
    const hook = await renderHook(() => useChargeAttention(other));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    verify.mockResolvedValue({ ok: false, reason: "unavailable", message: "Couldn't reach the server, try again" });
    await act(async () => { await hook.result.current.onVerify(); });
    expect(fix).not.toHaveBeenCalled();
    expect(hook.result.current.notice).toBe("Couldn't reach the server, try again");
    expect(hook.result.current.charge?.kind).toBe("authentication_required");
    expect(hook.result.current.busy).toBe(false);
  });

  it("a 409 not waiting drops the hold and shows the paid order", async () => {
    const id = "33333333-3333-4333-8333-333333333333";
    load.mockResolvedValue({ status: "charge", charge: { ...charge, orderId: id } });
    read.mockResolvedValue({ status: "unknown" });
    const hook = await renderHook(() => useChargeAttention(id));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    read.mockClear();
    read.mockResolvedValue({ status: "paid" });
    verify.mockResolvedValue({ ok: false, reason: "moved", message: "" });
    await act(async () => { await hook.result.current.onVerify(); });
    expect(fix).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledWith(id);
    expect(hook.result.current.toast).toBe("Card verified. We'll finish this charge.");
    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.charge).toBeNull();
  });

  it("a 409 not waiting refetches a canceled order and does not open Update card", async () => {
    const id = "44444444-4444-4444-8444-444444444444";
    load.mockResolvedValue({ status: "charge", charge: { ...charge, orderId: id } });
    read.mockResolvedValue({ status: "unknown" });
    const hook = await renderHook(() => useChargeAttention(id));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    read.mockResolvedValue({ status: "closed", message: "This charge was canceled." });
    verify.mockResolvedValue({ ok: false, reason: "moved", message: "" });
    await act(async () => { await hook.result.current.onVerify(); });
    expect(fix).not.toHaveBeenCalled();
    expect(hook.result.current.notice).toBe("This charge was canceled.");
    expect(hook.result.current.charge).toBeNull();
    expect(hook.result.current.toast).toBeNull();
  });
});

describe("verify and update buttons are busy while a payment call is in flight", () => {
  const noop = jest.fn();

  it("disables Verify your card and marks it busy", async () => {
    const view = await render(
      <ChargeAttention load="ready" charge={charge} busy onVerify={noop} onUpdateCard={noop} onRetry={noop} />,
    );
    const button = view.getByTestId("verify-card-action");
    expect(button).toBeDisabled();
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true, busy: true }));
  });

  it("disables Update card and marks it busy", async () => {
    const view = await render(
      <ChargeAttention
        load="ready"
        charge={{ ...charge, kind: "payment_needed" }}
        busy
        onVerify={noop}
        onUpdateCard={noop}
        onRetry={noop}
      />,
    );
    const button = view.getByTestId("payment-update-card");
    expect(button).toBeDisabled();
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true, busy: true }));
  });
});
