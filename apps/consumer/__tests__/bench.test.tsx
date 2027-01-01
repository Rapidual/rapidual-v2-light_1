import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockPush = jest.fn(), mockNavigate = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/lib/live", () => ({ currentUserId: async () => "w1" }));
const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
const mockUpload = jest.fn(async (..._a: unknown[]): Promise<{ error: unknown }> => ({ error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), storage: { from: () => ({ upload: (...a: unknown[]) => mockUpload(...a) }) } } }));
jest.mock("@/staff/lib/photos", () => ({ capturePhoto: async () => "file:///stain.jpg" }));
const mockShop = { on: true };
jest.mock("@/sameday/useSameDay", () => ({ useShop: () => ({ shop: { status: "ready", data: mockShop } }) }));

import { AddOnCard } from "@/addon/AddOnCard";
import { forgetAddOn } from "@/addon/data";
import { CareChoices, FlagProblem, ReadyLine } from "@/staff/components/Bench";
import { useBench } from "@/staff/store/bench";

const order = (over = {}) => ({ order_id: "o1", detergent: "scent_free", water: "cold", hang_dry: true, note: "Shirts on hangers", ready_at: null, goes_back: "2027-01-04", driver: null, flags: [], ...over });
const board = async (over = {}) => { mockAnswers.plant_board = { on: true, orders: [order(over)] }; await useBench.getState().load(); };
beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(mockAnswers)) delete mockAnswers[k];
  useBench.getState().forget();
  forgetAddOn();
  mockShop.on = true;
  global.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(1) })) as unknown as typeof fetch;
});

describe("the bench", () => {
  it("shows exactly how they like it", async () => {
    await board();
    await render(<CareChoices orderId="o1" />);
    for (const words of ["No scent", "Cold wash", "Hang dry", "Shirts on hangers"]) expect(screen.getByText(words)).toBeOnTheScreen();
  });
  it("is nothing on a server without it, or while it's off", async () => {
    await useBench.getState().load();
    await render(<><CareChoices orderId="o1" /><FlagProblem orderId="o1" /></>);
    expect(screen.queryByTestId("bench-care")).toBeNull();
    expect(screen.queryByTestId("bench-flags")).toBeNull();
  });
  it("sends a stain with its photo in three taps, and says Ops has it", async () => {
    await board();
    mockAnswers.flag_order = "f1";
    await render(<FlagProblem orderId="o1" />);
    await fireEvent.press(screen.getByTestId("flag-stain"));
    await act(async () => { await fireEvent.press(screen.getByTestId("flag-photo")); });
    await act(async () => { await fireEvent.press(screen.getByTestId("flag-send")); });
    const path = mockUpload.mock.calls[0]![0];
    // Not in the order's own folder: that's the one its customer can open.
    expect(path).toMatch(/^w1\/plant\/o1-\d+\.jpg$/);
    expect(mockRpc).toHaveBeenCalledWith("flag_order", { p_order: "o1", p_kind: "stain", p_note: null, p_photo: path });
    expect(screen.getByTestId("flag-said")).toHaveTextContent("Ops has it.");
  });
  it("never says Ops has it when the photo or the flag didn't go", async () => {
    await board();
    mockUpload.mockResolvedValueOnce({ error: { message: "no" } });
    await render(<FlagProblem orderId="o1" />);
    await fireEvent.press(screen.getByTestId("flag-damage"));
    await act(async () => { await fireEvent.press(screen.getByTestId("flag-photo")); });
    await act(async () => { await fireEvent.press(screen.getByTestId("flag-send")); });
    expect(screen.getByTestId("flag-said")).toHaveTextContent("The photo didn't upload. Try again, or send it without one.");
    expect(mockRpc).not.toHaveBeenCalledWith("flag_order", expect.anything());
    await act(async () => { await fireEvent.press(screen.getByTestId("flag-send")); });
    expect(screen.getByTestId("flag-said")).toHaveTextContent("That didn't reach Ops. Try again.");
  });
  it("says when it goes back, only once it's really ready", async () => {
    await board();
    const view = await render(<ReadyLine orderId="o1" />);
    expect(view.queryByTestId("bench-ready")).toBeNull();
    await act(async () => { await board({ ready_at: "2027-01-02T22:10:00Z", driver: "Dana" }); });
    expect(view.getByTestId("bench-ready")).toHaveTextContent(/^Ready since 2:10 PM\. Goes back \w+ with Dana\.$/);
  });
});

describe("a store order on the same trip", () => {
  const offer = { order_id: "o1", date: "2027-01-04", kind: "laundry_return", fee_cents: 399, ready: true };
  it("shows the server's own price, and opens the stores", async () => {
    mockAnswers.my_add_on = { on: true, push: false, offer };
    await render(<AddOnCard />);
    expect(await screen.findByText("Add something from a store. Delivery is $3.99 on the same trip.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("add-on-shop"));
    expect(mockNavigate).toHaveBeenCalledWith("/(tabs)/marketplace");
  });
  it("isn't asked about, or shown, until stores are on for them", async () => {
    mockShop.on = false;
    mockAnswers.my_add_on = { on: true, push: false, offer };
    await render(<AddOnCard />);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(screen.queryByTestId("add-on")).toBeNull();
  });
});
