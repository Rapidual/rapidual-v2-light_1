import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, { data: unknown; error?: unknown }> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => ({ error: null, status: 200, ...(mockAnswers[name] ?? { data: null, error: { message: "no" }, status: 404 }) }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a) } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockHand = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock("@/admin/sameday/export", () => ({ ...jest.requireActual("@/admin/sameday/export"), hand: (...a: unknown[]) => mockHand(...a) }));

import DriverPayroll from "../app/(admin)/driver-pay";
import { centsTyped, exportPayroll, payrollRows, readBoard } from "@/admin/pay/data";
import { MyEarnings } from "@/staff/components/earnings/MyEarnings";
import { readEarnings, refreshPayOn, spell, usePayOn } from "@/staff/data/driverPay";
import { ocToday } from "@/staff/lib/ocDate";

const day = (over = {}) => ({ day: ocToday(), laundry_cents: 800, laundry_stops: 2, store_cents: 800, store_stops: 2, bundle_cents: 300, bundled: 1, trip_cents: 0, trips: 0, miles_cents: 304, tip_cents: 5000, other_cents: 0, minutes: 130, miles: 8, online_minutes: 330, floor_cents: 4690, short: false, ...over });
const period = (over = {}) => ({ start: "2026-12-28", end: "2027-01-10", closed: false, minutes: 130, miles: 8, floor_cents: 4690, earned_cents: 2204, tip_cents: 5000, top_up_cents: 2486, ...over });
const rates = { laundry_stop_cents: 400, store_stop_cents: 400, bundled_store_cents: 300, mile_cents: 38 };
const mine = (over = {}) => ({ days: [day()], period: period(), top_ups_cents: 0, rates, ...over });
const board = (over = {}) => ({ enabled: true, today: "2026-12-31", rates: { ...rates, effective_from: "2026-12-28", min_wage_cents: null }, next: null, law: { wage_cents: 1690, mile_cents: 37 }, bundled: 3, start: "2026-12-28", first: "2026-12-28",
  drivers: [{ ...period(), driver_id: "d1", name: "Dana Lee", on: true, days: [day({ short: true })] }], ...over });
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("what a driver sees", () => {
  it("adds up every kind of pay, and keeps tips out of the guarantee", async () => {
    mockAnswers.my_earnings = { data: mine() };
    await render(<MyEarnings />);
    expect(await screen.findByTestId("my-earnings-total")).toHaveTextContent("$72.04");
    expect(screen.getByText("4 stops in 5 hr 30 min online")).toBeOnTheScreen();
    expect(screen.getByTestId("earned-tips")).toBeOnTheScreen();
    expect(screen.queryByTestId("earned-trip")).toBeNull();
    expect(screen.getByTestId("guarantee")).toHaveTextContent(/\$24\.86 under your guarantee/);
    expect(screen.getByTestId("guarantee-earned")).toHaveTextContent(/\$22\.04/);
  });
  it("says it plainly either way once the 14 days are over", async () => {
    mockAnswers.my_earnings = { data: mine({ period: period({ closed: true }) }) };
    const a = await render(<MyEarnings />);
    expect(await screen.findByText("We added $24.86")).toBeOnTheScreen();
    await a.unmount();
    mockAnswers.my_earnings = { data: mine({ period: period({ top_up_cents: 0, earned_cents: 9000 }) }) };
    await render(<MyEarnings />);
    expect(await screen.findByText("You're over your guarantee")).toBeOnTheScreen();
  });
  it("shows no amount at all when one is missing", async () => {
    expect(readEarnings(mine({ days: [day({ miles_cents: undefined })] }))).toBeNull();
    mockAnswers.my_earnings = { data: mine({ days: [day({ miles_cents: null })] }) };
    await render(<MyEarnings />);
    expect(await screen.findByTestId("my-earnings-error")).toBeOnTheScreen();
  });
  it("has no rate of its own: none saved, none shown, and none in the code", async () => {
    mockAnswers.my_earnings = { data: mine({ rates: null, days: [], period: period({ minutes: 0, miles: 0, floor_cents: 0, earned_cents: 0, tip_cents: 0, top_up_cents: 0 }) }) };
    await render(<MyEarnings />);
    expect(await screen.findByTestId("my-earnings-total")).toHaveTextContent("$0.00");
    expect(screen.queryByTestId("pay-rates")).toBeNull();
    expect(screen.queryByTestId("guarantee")).toBeNull();
    const app = path.resolve(__dirname, "..");
    for (const file of ["src/staff/components/earnings/MyEarnings.tsx", "src/staff/components/earnings/Chrome.tsx", "src/staff/data/driverPay.ts", "app/(drive)/(tabs)/earnings.tsx", "app/(drive)/earnings/pay.tsx"]) {
      expect(`${file}: ${(fs.readFileSync(path.join(app, file), "utf8").match(/\$\d/g) ?? []).join()}`).toBe(`${file}: `);
    }
  });
  it("is off on a server without it, and a lost signal changes nothing", async () => {
    usePayOn.setState({ on: true });
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: "Network request failed" }, status: 0 });
    expect(await refreshPayOn()).toBe(true);
    expect(await refreshPayOn()).toBe(false);
  });
});

describe("what Ops sees", () => {
  it("sends the rates in cents, starting when they said", async () => {
    mockAnswers.driver_pay_board = { data: board() };
    mockAnswers.save_pay_rates = { data: null };
    await render(<DriverPayroll />);
    await fireEvent.press(await screen.findByTestId("segment-rates"));
    await fireEvent.changeText(screen.getByTestId("rate-bundle"), "3.50");
    await act(async () => { await fireEvent.press(screen.getByTestId("rates-save")); });
    expect(mockRpc).toHaveBeenCalledWith("save_pay_rates", { p_from: "2027-01-01", p_rates: { laundry_stop_cents: 400, store_stop_cents: 400, bundled_store_cents: 350, mile_cents: 38 } });
    expect([centsTyped("4"), centsTyped("$4.5"), centsTyped("0.38"), centsTyped("4,00"), centsTyped("")]).toEqual([400, 450, 38, null, null]);
  });
  it("points at a day the phone missed, and needs a reason to correct it", async () => {
    mockAnswers.driver_pay_board = { data: board() };
    mockAnswers.fix_driver_miles = { data: null };
    await render(<DriverPayroll />);
    expect(await screen.findByTestId("payroll-look")).toHaveTextContent(/^One day's miles need a look/);
    await fireEvent.press(screen.getByTestId("payroll-days"));
    await fireEvent.press(screen.getByTestId(`payroll-day-${ocToday()}`));
    await fireEvent.changeText(screen.getByTestId("fix-miles-number"), "20");
    await fireEvent.press(screen.getByTestId("fix-miles-save"));
    expect(mockRpc).not.toHaveBeenCalledWith("fix_driver_miles", expect.anything());
    await fireEvent.changeText(screen.getByTestId("fix-miles-why"), "Odometer photo");
    await act(async () => { await fireEvent.press(screen.getByTestId("fix-miles-save")); });
    expect(mockRpc).toHaveBeenCalledWith("fix_driver_miles", { p_driver: "d1", p_day: ocToday(), p_miles: 20, p_reason: "Odometer photo" });
  });
  it("puts the whole guarantee in the payroll file, and says when it isn't final", async () => {
    const b = readBoard(board())!;
    expect(payrollRows(b)[0]).toMatchObject({ driver: "Dana Lee", pay_without_tips_cents: 2204, prop22_guarantee_cents: 4690, prop22_top_up_cents: 2486, tips_cents: 5000, total_cents: 9690, final: false });
    expect(await exportPayroll(b, "payroll")).toBeNull();
    expect(mockHand.mock.calls[0]![0]).toBe("driver-payroll-2026-12-28-so-far.csv");
    expect(String(mockHand.mock.calls[0]![1])).toContain("prop22_top_up_usd");
    // One driver we can't read means it isn't the payroll.
    expect(readBoard(board({ drivers: [{ name: "x" }] }))).toBeNull();
  });
});
it("says time the way people do", () => { expect([spell(0), spell(45), spell(60), spell(250)]).toEqual(["0 min", "45 min", "1 hr", "4 hr 10 min"]); });
