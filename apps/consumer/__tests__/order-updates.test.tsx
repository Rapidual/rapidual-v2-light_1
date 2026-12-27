import { act, fireEvent, render, renderHook, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a) } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockBuzz = jest.fn();
jest.mock("@/lib/haptics", () => ({ ...jest.requireActual("@/lib/haptics"), success: () => mockBuzz() }));

import { MUTABLE_EVENTS, isMuted, isOrderUpdate } from "@rapidual/shared";
import Updates from "../app/(admin)/updates";
import { CHOICES } from "../app/notifications";
import { LINE_MS, forgetUpdates, readLine, refreshUpdatesOn, useTimeline, useUpdatesOn } from "@/updates/data";
import { Timeline } from "@/updates/Timeline";

const step = (key: string, state: string, at: string | null = null) => ({ key, state, at });
const store = (over = {}) => ({ on: true, ended: false, problem: false, asking: false, photo: false, steps: [step("placed", "done", "2027-01-05T17:00:00Z"), step("buying", "now", "2027-01-05T17:20:00Z"), step("bought", "next"), step("on_way", "next"), step("delivered", "next")], ...over });
beforeEach(() => { jest.clearAllMocks(); forgetUpdates(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("the timeline", () => {
  it("says where it is in words, with a time only for what happened", async () => {
    await render(<Timeline line={readLine(store()) as never} />);
    expect(screen.getByText("We're buying it")).toBeOnTheScreen();
    expect(screen.getByLabelText(/^We have it, .+, done$/)).toBeOnTheScreen();
    expect(screen.getByLabelText("On the way, not yet")).toBeOnTheScreen();
  });
  it("puts a question first, and is plain about a problem", async () => {
    const a = await render(<Timeline line={readLine(store({ asking: true })) as never} />);
    expect(screen.getByTestId("timeline-note")).toHaveTextContent("Something's out. We need your answer.");
    await a.rerender(<Timeline line={readLine(store({ problem: true })) as never} />);
    expect(screen.getByTestId("timeline-note")).toHaveTextContent(/we'll call you/);
  });
  it("shows nothing for a canceled order, or an answer it doesn't know", async () => {
    await render(<Timeline line={readLine(store({ ended: true, steps: [] })) as never} />);
    expect(screen.queryByTestId("timeline")).toBeNull();
    expect(readLine(store({ steps: [step("teleported", "now")] }))).toBeNull();
    expect(readLine({ on: false })).toBe("off");
  });
  it("looks again while it's moving, taps once when a step lands, and stops when it's here", async () => {
    jest.useFakeTimers();
    mockAnswers.order_timeline = store();
    const hook = await renderHook(() => useTimeline("store", "o1"));
    await act(async () => undefined);
    expect(hook.result.current?.steps[1]!.state).toBe("now");
    expect(mockBuzz).not.toHaveBeenCalled();
    mockAnswers.order_timeline = store({ steps: store().steps.map((s) => ({ ...s, state: "done" })) });
    await act(async () => { jest.advanceTimersByTime(LINE_MS); });
    expect(mockBuzz).toHaveBeenCalledTimes(1);
    const asked = mockRpc.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(LINE_MS * 5); });
    expect(mockRpc.mock.calls.length - asked).toBeLessThanOrEqual(1);
    jest.useRealTimers();
  });
});

describe("what they can turn off", () => {
  it("has a switch for each step, and none for a question or a charge", () => {
    expect(CHOICES.filter((c) => c.step).map((c) => c.events[0])).toEqual(["order.confirmed", "order.bought", "laundry.ready"]);
    expect(MUTABLE_EVENTS.some((e) => /swap|charge/.test(e))).toBe(false);
    expect(isMuted("shop.swap", ["shop.swap"])).toBe(false);
  });
  it("keeps every step in the app for someone with notifications off, and never a driver's work", () => { expect(["laundry.delivered", "shop.on_way", "driver.offer", null].map(isOrderUpdate)).toEqual([true, true, false, false]); });
  it("is off on a server without it", async () => {
    useUpdatesOn.setState({ on: true });
    await refreshUpdatesOn();
    expect(useUpdatesOn.getState().on).toBe(false);
  });
});

describe("the log for Ops", () => {
  const row = (over = {}) => ({ key: "swap-1", milestone: "substitution_needed", order_id: "b1300000-0000-4000-8000-00000000ab12", title: "Blue mug is out", body: "Want Green mug instead?", at: "2027-01-05T17:25:00Z", name: "Casey", phone: "7145550101", state: "failed", tries: 5, error: "x", next_at: null, resent: 0, can_resend: true, ...over });
  const log = (rows: unknown[]) => ({ on: true, counts: { day: 12, trouble: rows.length }, rows });
  it("puts what didn't get there first, with a way to send it or call", async () => {
    mockAnswers.update_log = log([row(), row({ key: "clean-2", milestone: "ready_for_return", state: "no_phone", can_resend: true })]);
    await render(<Updates />);
    expect(await screen.findByTestId("updates-trouble")).toHaveTextContent(/2/);
    expect(screen.getByText(/They have a clock on this one/)).toBeOnTheScreen();
    // Sending again can't help someone with nothing to send it to.
    expect(screen.queryByTestId("update-again-clean-2")).toBeNull();
    expect(screen.getAllByLabelText("Call Casey, (714) 555-0101")).toHaveLength(2);
    await act(async () => { await fireEvent.press(screen.getByTestId("update-again-swap-1")); });
    expect(screen.getByTestId("update-problem")).toBeOnTheScreen();
    mockAnswers.resend_update = "sending";
    mockAnswers.update_log = log([]);
    await act(async () => { await fireEvent.press(screen.getByTestId("update-again-swap-1")); });
    expect(mockRpc).toHaveBeenCalledWith("resend_update", { p_key: "swap-1" });
    expect(await screen.findByText("Everything got there")).toBeOnTheScreen();
  });
  it("finds one order's messages", async () => {
    mockAnswers.update_log = log([]);
    await render(<Updates />);
    await fireEvent.changeText(await screen.findByTestId("updates-find"), " AB12 ");
    await act(async () => { await fireEvent(screen.getByTestId("updates-find"), "submitEditing"); });
    expect(mockRpc).toHaveBeenLastCalledWith("update_log", { p_only: "trouble", p_find: "AB12" });
  });
});
