import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockRpc = jest.fn(); const mockInvoke = jest.fn();
const mockFrom = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { from: (t: string) => { const q: Record<string, unknown> = {}; q.select = () => q; q.eq = () => q; q.maybeSingle = async () => mockFrom(t); return q; }, rpc: (...a: unknown[]) => mockRpc(...a), functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
let mockAddresses: unknown[] = [];
jest.mock("@/lib/addresses", () => ({ ...jest.requireActual("@/lib/addresses"), fetchAddresses: async () => mockAddresses }));

import Addresses from "../app/addresses";
import { forgetSeen } from "@/lib/seen";
import { useRoles } from "@/store/roles";
import { listSavedCards } from "@/lib/savedCards";
import { stopsDone } from "@/staff/lib/earnings";
import { Text, usePull } from "@rapidual/ui";

beforeEach(() => { jest.clearAllMocks(); forgetSeen(); mockRpc.mockResolvedValue({ data: [], error: null, status: 200 }); });

it("two screens asking for cards at once both get them", async () => {
  const visa = { id: "pm_1", brand: "visa", last4: "4242", exp: "12/34", isDefault: true };
  const answers: ((v: unknown) => void)[] = [];
  mockInvoke.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  const first = listSavedCards(), second = listSavedCards();
  answers[0]!({ data: { ok: true, cards: [] }, error: null });
  answers[1]!({ data: { ok: true, cards: [visa] }, error: null });
  // The older one waits for the newer answer. It never says the card didn't load.
  expect(await first).toEqual({ ok: true, cards: [{ ...visa, brand: "Visa" }] });
  expect(await second).toEqual(await first);
});

it("pulls down to ask again, and stops when it has an answer", async () => {
  let done = () => undefined as void;
  const ask = jest.fn(() => new Promise<void>((resolve) => { done = resolve; }));
  function Pull({ on }: { on?: () => Promise<unknown> }) { const pull = usePull(on); return <Text testID="pull" onPress={() => pull?.props.onRefresh?.()}>{pull ? (pull.props.refreshing ? "asking" : "ready") : "nothing to ask"}</Text>; }
  const view = await render(<Pull on={ask} />);
  await fireEvent.press(screen.getByTestId("pull"));
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("pull")).toHaveTextContent("asking");
  await act(async () => { done(); });
  expect(screen.getByTestId("pull")).toHaveTextContent("ready");
  await view.rerender(<Pull />);
  expect(screen.getByTestId("pull")).toHaveTextContent("nothing to ask");
});

it("counts one stop as one", () => { expect([stopsDone(1), stopsDone(2)]).toEqual(["1 stop completed", "2 stops completed"]); });

describe("saved addresses", () => {
  const home = { id: "a1", label: "Home", line1: "1 Test Way", city: "Irvine", state: "CA", zip: "92614", lat: 33.68, lng: -117.83 };
  it("lists them, and removes one only when the server says it's free", async () => {
    mockAddresses = [home, { ...home, id: "a2", label: "Work", line1: "2 Test Way" }];
    await render(<Addresses />);
    await fireEvent.press(await screen.findByTestId("address-remove-a2"));
    mockRpc.mockResolvedValueOnce({ data: null, error: { hint: "said", message: "An order is still using this address. You can remove it once that's done." } });
    await fireEvent.press(screen.getByTestId("address-remove-yes"));
    expect(await screen.findByText(/An order is still using this address/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("address-remove-yes"));
    await waitFor(() => expect(screen.queryByText("Work · 2 Test Way")).toBeNull());
    expect(mockRpc).toHaveBeenLastCalledWith("remove_address", { p_address: "a2" });
    expect(screen.getByText("Home · 1 Test Way")).toBeOnTheScreen();
  });
});

it("doesn't send a store owner home before the server has said whether they have a store", async () => {
  let say: (v: unknown) => void = () => undefined;
  mockFrom.mockImplementation((table: string) => (table === "profiles" ? { data: { is_driver: false, is_washhq: false, is_admin: false }, error: null } : new Promise((ok) => { say = ok; })));
  const asked = useRoles.getState().refresh("owner");
  expect(useRoles.getState()).toMatchObject({ userId: "owner", asking: true });
  say({ data: { partner_id: "p" }, error: null });
  await asked;
  expect(useRoles.getState()).toMatchObject({ asking: false, roles: { partner: true } });
});
