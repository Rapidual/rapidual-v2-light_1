import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (mockAnswers[name] instanceof Error ? { data: null, error: { message: (mockAnswers[name] as Error).message, hint: "said", code: "P0001" }, status: 400 } : name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), functions: { invoke: jest.fn() }, storage: { from: () => ({}) } } }));
const mockPush = jest.fn(), mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useLocalSearchParams: () => ({ id: "o1" }), useRouter: () => ({ push: mockPush, navigate: mockPush, back: jest.fn(), replace: mockReplace, canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/store/online", () => ({ useOnline: (pick: (s: { online: boolean }) => unknown) => pick({ online: true }), useTryAgain: () => undefined, useOnReconnect: () => undefined }));
const mockOps = { ready: true, roles: { admin: true }, drivers: [], assignStop: jest.fn() };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));
let mockIds = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `r${++mockIds}` }));

import OpsRoom from "../app/(admin)/room";
import OrderHelpScreen from "../app/help/[id]";
import { readContext } from "@/admin/roomContext";

const help = (over = {}) => ({ on: true, found: true, store: false, code: "AB12CD", gate: true, items: false, asked: [], ...over });
beforeEach(() => { jest.clearAllMocks(); mockIds = 0; for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("help for one order", () => {
  it("offers only what fits this order", async () => {
    mockAnswers.order_help = help();
    const { unmount } = await render(<OrderHelpScreen />);
    expect(await screen.findByTestId("ask-gate")).toBeOnTheScreen();
    expect(screen.getByTestId("ask-laundry")).toBeOnTheScreen();
    expect(screen.queryByTestId("ask-item")).toBeNull();
    await unmount();
    mockAnswers.order_help = help({ store: true, gate: false, items: true });
    await render(<OrderHelpScreen />);
    await fireEvent.press(await screen.findByTestId("ask-item"));
    expect(mockPush).toHaveBeenCalledWith("/shop/report/o1");
    expect(screen.queryByTestId("ask-gate")).toBeNull();
    expect(screen.queryByTestId("ask-laundry")).toBeNull();
  });
  it("sends a new gate code to the driver, and says so", async () => {
    mockAnswers.order_help = help(); mockAnswers.change_order_gate = null;
    await render(<OrderHelpScreen />);
    await fireEvent.press(await screen.findByTestId("ask-gate"));
    await fireEvent.changeText(screen.getByTestId("ask-words"), " 88# ");
    await act(async () => { await fireEvent.press(screen.getByTestId("ask-send")); });
    expect(mockRpc).toHaveBeenCalledWith("change_order_gate", { p_id: "o1", p_code: "88#" });
    expect(screen.getByTestId("ask-said")).toHaveTextContent(/Your driver has the new code\./);
  });
  it("a question that didn't send keeps its words, and sending it again is the same question", async () => {
    mockAnswers.order_help = help(); mockAnswers.ask_order_help = new Error("Tell us a little more.");
    await render(<OrderHelpScreen />);
    await fireEvent.press(await screen.findByTestId("ask-laundry"));
    await fireEvent.changeText(screen.getByTestId("ask-words"), "My shirt?");
    await act(async () => { await fireEvent.press(screen.getByTestId("ask-send")); });
    expect(screen.getByTestId("ask-problem")).toHaveTextContent("Tell us a little more.");
    expect(screen.getByTestId("ask-words").props.value).toBe("My shirt?");
    mockAnswers.ask_order_help = "c1";
    await act(async () => { await fireEvent.press(screen.getByTestId("ask-send")); });
    const sent = mockRpc.mock.calls.filter(([n]) => n === "ask_order_help").map(([, a]) => (a as { p_request: string }).p_request);
    expect(sent).toHaveLength(2);
    expect(new Set(sent).size).toBe(1);
  });
  it("shows the answer with the question", async () => {
    mockAnswers.order_help = help({ asked: [{ id: "c1", topic: "laundry", text: "My shirt?", at: "2026-12-26T18:00:00Z", answer: "It's clean.", done: true }, { id: "c2", topic: "concierge", text: "Late?", at: "2026-12-26T17:00:00Z", answer: null, done: false }] });
    await render(<OrderHelpScreen />);
    expect(await screen.findByTestId("asked-c1")).toHaveTextContent(/It's clean\./);
    expect(screen.getByTestId("asked-c2")).toHaveTextContent(/Someone will answer you here\./);
  });
  it("someone else's order, or help that's off, still leaves a way to reach us", async () => {
    mockAnswers.order_help = { on: true, found: false };
    const { unmount } = await render(<OrderHelpScreen />);
    expect(await screen.findByText("That order isn't on your account")).toBeOnTheScreen();
    await unmount();
    mockAnswers.order_help = { on: false };
    await render(<OrderHelpScreen />);
    expect(await screen.findByText("Call us, and we'll help")).toBeOnTheScreen();
    expect(screen.getByTestId("support-call")).toBeOnTheScreen();
  });
});

describe("answering from the war room", () => {
  it("has the order beside the question, and the answer goes to them", async () => {
    mockAnswers.ops_room = { on: true, now: new Date().toISOString(), amber_minutes: 45, stops: [], to_buy: [], reports: [{ id: "c1", source: "customer", kind: "other", details: "My shirt?", photo_path: null, at: "2026-12-26T18:00:00Z", order_id: "o1", shop_order_id: null, name: "Casey", phone: null, own_form: false, refundable_cents: 0, refunds: [] }] };
    mockAnswers.room_context = [{ id: "c1", topic: "laundry", code: "AB12CD", store: false, stage: "washing", bags: 2, address: "1 Test St, 92660", orders: 1, stops: [{ kind: "laundry_return", status: "pending", date: "2026-12-28", driver: null, at: null }] }];
    mockAnswers.answer_order_help = null;
    await render(<OpsRoom />);
    await fireEvent.press(await screen.findByTestId("segment-reports"));
    expect(screen.getByTestId("room-about-c1")).toHaveTextContent(/Laundry AB12CD, 1 Test St, 92660.*Washing, 2 bags, first order.*Return: .*no driver yet/);
    await fireEvent.press(screen.getByTestId("room-reply-c1"));
    await fireEvent.changeText(screen.getByTestId("room-words-c1"), " It's here. ");
    await act(async () => { await fireEvent.press(screen.getByTestId("room-send-c1")); });
    expect(mockRpc).toHaveBeenCalledWith("answer_order_help", { p_claim: "c1", p_text: "It's here." });
  });
  it("skips what it doesn't know, and never makes a step up", () => {
    const got = readContext([{ id: "c1", stops: [{ kind: "new_kind", date: "2026-12-28" }], stage: "something_new" }]);
    expect(got?.get("c1")?.about).toEqual([]);
  });
});
