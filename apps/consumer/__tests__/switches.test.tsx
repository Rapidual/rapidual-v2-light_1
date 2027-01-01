import { act, fireEvent, render } from "@testing-library/react-native";
import Switches from "../app/(admin)/switches";
import { readSwitch, stateWords } from "@/admin/switches";

const mockRpc = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }), useNavigation: () => ({ addListener: () => () => undefined, setOptions: jest.fn() }), useFocusEffect: (run: () => void) => { const { useEffect } = jest.requireActual<typeof import("react")>("react"); useEffect(() => { run(); }, [run]); } }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));

const ROOM = { key: "ops_room", title: "War room", says: "Late stops and reports.", tries: true, asks: null, missing: [], state: "off", testers: 0, changed: null };
const HELP = { ...ROOM, key: "order_help", title: "Ask about this order", asks: "Someone answers from 8 AM to 8 PM.", missing: ["Turn on the war room. This shows up in it."] };
const LINKS = { ...ROOM, key: "public_tracking_links", title: "Tracking links", tries: false, state: "on", changed: { at: "2027-01-05T20:00:00Z", by: "Thomas" } };
const good = (data: unknown) => ({ data, error: null, status: 200 });
const bad = (message: string, hint?: string, status = 400) => ({ data: null, error: { message, hint }, status });
beforeEach(() => jest.clearAllMocks());

describe("Switches", () => {
  it("shows what's on, what's off, and what isn't ready", async () => {
    mockRpc.mockResolvedValue(good([ROOM, HELP, LINKS]));
    const view = await render(<Switches />);
    expect(await view.findByTestId("switch-public_tracking_links")).toHaveTextContent(/On/);
    expect(view.getByTestId("switch-ops_room")).toHaveTextContent(/Off/);
    expect(view.getByTestId("switch-order_help")).toHaveTextContent(/Not ready/);
    await fireEvent.press(view.getByTestId("switch-order_help"));
    expect(await view.findByTestId("switch-missing")).toHaveTextContent(/Turn on the war room/);
    expect(view.queryByTestId("switch-on")).toBeNull();
    expect(view.queryByTestId("switch-you")).toBeNull();
  });
  it("tries one alone, then reads the list again, because the next one may be ready", async () => {
    mockRpc.mockResolvedValueOnce(good([ROOM, HELP])).mockResolvedValueOnce(good({ ...ROOM, state: "you", testers: 1 })).mockResolvedValue(good([{ ...ROOM, state: "you", testers: 1 }, { ...HELP, missing: [] }]));
    const view = await render(<Switches />);
    await fireEvent.press(await view.findByTestId("switch-ops_room"));
    await fireEvent.press(await view.findByTestId("switch-you"));
    expect(mockRpc).toHaveBeenCalledWith("set_switch", { p_key: "ops_room", p_to: "you" });
    await act(async () => undefined);
    expect(view.getByTestId("switch-ops_room")).toHaveTextContent(/Just you/);
    expect(view.getByTestId("switch-order_help")).toHaveTextContent(/Off/);
    await fireEvent.press(view.getByTestId("switch-order_help"));
    expect(await view.findByTestId("switch-asks")).toHaveTextContent(/8 AM to 8 PM/);
  });
  it("turns one off, says who changed it, and offers no trial where there isn't one", async () => {
    mockRpc.mockResolvedValueOnce(good([LINKS])).mockResolvedValueOnce(good({ ...LINKS, state: "off" })).mockResolvedValue(good([{ ...LINKS, state: "off" }]));
    const view = await render(<Switches />);
    await fireEvent.press(await view.findByTestId("switch-public_tracking_links"));
    expect(await view.findByText("Last changed by Thomas, Jan 5")).toBeOnTheScreen();
    expect(view.queryByTestId("switch-you")).toBeNull();
    await fireEvent.press(view.getByTestId("switch-off"));
    expect(mockRpc).toHaveBeenCalledWith("set_switch", { p_key: "public_tracking_links", p_to: "off" });
    await act(async () => undefined);
    expect(view.getByTestId("switch-public_tracking_links")).toHaveTextContent(/Off/);
  });
  it("says why not, in the sheet, and changes nothing", async () => {
    mockRpc.mockResolvedValueOnce(good([ROOM])).mockResolvedValueOnce(bad("Not yet. Turn on the war room.", "said")).mockResolvedValueOnce(bad("function blew up")).mockRejectedValueOnce(new Error("offline"));
    const view = await render(<Switches />);
    await fireEvent.press(await view.findByTestId("switch-ops_room"));
    await fireEvent.press(await view.findByTestId("switch-on"));
    expect(await view.findByTestId("switch-problem")).toHaveTextContent("Not yet. Turn on the war room.");
    await fireEvent.press(view.getByTestId("switch-on"));
    expect(await view.findByTestId("switch-problem")).toHaveTextContent("That didn't save. Try again.");
    await fireEvent.press(view.getByTestId("switch-on"));
    expect(view.getByTestId("switch-problem")).not.toHaveTextContent("blew up");
    expect(view.getByTestId("switch-ops_room", { includeHiddenElements: true })).toHaveTextContent(/Off/);
  });
  it("says when the server is older, and when it can't be reached", async () => {
    mockRpc.mockResolvedValue(bad("x", undefined, 404));
    expect(await (await render(<Switches />)).findByTestId("switches-old")).toBeOnTheScreen();
    mockRpc.mockResolvedValue(bad("x", undefined, 500));
    expect(await (await render(<Switches />)).findByText(/Try again/)).toBeOnTheScreen();
  });
  it("reads only what it knows", () => {
    expect(readSwitch({ ...ROOM, state: "maybe" })).toBeNull();
    expect(readSwitch(null)).toBeNull();
    const some = readSwitch({ ...ROOM, state: "some", testers: 3 });
    expect(some && stateWords(some)).toBe("3 people");
    const me = readSwitch({ ...ROOM, state: "you", testers: 2 });
    expect(me && stateWords(me)).toBe("You and 1 more");
  });
});
