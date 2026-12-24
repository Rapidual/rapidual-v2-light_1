import { act, renderHook } from "@testing-library/react-native";
import { useChargeAttention } from "../src/hooks/useChargeAttention";
import { loadUnpaidCharge, readHeldOrder } from "@/data/repo";
import { verifyLaundryCard } from "@/lib/payments";
import type { UnpaidCharge } from "../src/data/unpaidCharge";

jest.mock("expo-router", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return {
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  };
});
jest.mock("@/data/repo", () => ({
  loadUnpaidCharge: jest.fn(),
  readHeldOrder: jest.fn(),
}));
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

beforeEach(() => {
  jest.useFakeTimers();
  load.mockReset();
  read.mockReset();
  verify.mockReset();
  load.mockResolvedValue({ status: "charge", charge });
  read.mockResolvedValue({ status: "holding" });
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

async function hold() {
  const hook = await renderHook(() => useChargeAttention(ORDER));
  await act(async () => { await Promise.resolve(); });
  verify.mockResolvedValue({ ok: true, message: "ok" });
  await act(async () => { await hook.result.current.onVerify(); });
  return hook;
}

describe("held order settlement", () => {
  it("says Card verified only when the order read is paid or charged", async () => {
    const hook = await hold();
    read.mockResolvedValue({ status: "paid" });
    load.mockResolvedValue({ status: "empty" });
    await act(async () => { jest.advanceTimersByTime(3000); await Promise.resolve(); });
    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.toast).toMatch(/Card verified/);
    expect(read).toHaveBeenCalledWith(ORDER);
  });

  it("shows Update card when that order is failed or payment_needed, without saying verified", async () => {
    const hook = await hold();
    read.mockResolvedValue({ status: "needs_card", charge: { ...charge, kind: "payment_needed" } });
    await act(async () => { jest.advanceTimersByTime(3000); await Promise.resolve(); });
    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.toast).toBeNull();
    expect(hook.result.current.charge?.kind).toBe("payment_needed");
    expect(hook.result.current.charge?.orderId).toBe(ORDER);
  });

  it("keeps Verifying when the unpaid query is empty and the order read is unknown", async () => {
    const hook = await hold();
    read.mockResolvedValue({ status: "unknown" });
    load.mockResolvedValue({ status: "empty" });
    await act(async () => { jest.advanceTimersByTime(3000); await Promise.resolve(); });
    expect(hook.result.current.notice).toBe("Verifying your card…");
    expect(hook.result.current.toast).toBeNull();
  });
});
