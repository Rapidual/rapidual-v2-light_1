import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render } from "@testing-library/react-native";

const mockSegments = jest.fn((): string[] => ["(tabs)"]);
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn() }), useSegments: () => mockSegments() }));
jest.mock("@/staff/components/DriverPresence", () => ({ DriverPresence: () => { const { Text } = jest.requireActual("react-native"); return <Text>sharing</Text>; } }));
jest.mock("@/staff/components/OfferHost", () => ({ OfferHost: () => { const { Text } = jest.requireActual("react-native"); return <Text>offers</Text>; } }));
jest.mock("@/staff/lib/location", () => ({ startBackgroundLocation: jest.fn(), stopBackgroundLocation: jest.fn() }));
let mockStore: { data: unknown; error: unknown } = { data: null, error: null };
let mockProfile: { data: unknown; error: unknown } = { data: null, error: null };
jest.mock("@/lib/supabase", () => ({
  supabase: { from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => (table === "partner_members" ? mockStore : mockProfile) }) }) }) },
}));

import { ModeSwitch } from "../src/components/ModeSwitch";
import { useRoles } from "../src/store/roles";
import { DriverPresenceHost } from "../src/staff/components/DriverPresenceHost";
import { useShift } from "../src/staff/store/shift";

const roles = (over = {}) => ({ driver: false, washhq: false, admin: false, partner: false, building: false, ...over });
const row = (over = {}) => ({ data: { is_driver: false, is_washhq: false, is_admin: false, ...over }, error: null });
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  useRoles.setState({ roles: roles(), userId: null, lastMode: null, restored: false });
  useShift.setState({ status: "unknown" });
  mockSegments.mockReturnValue(["(tabs)"]);
  mockStore = { data: null, error: null };
});

describe("jobs come from the server", () => {
  it("reads them, and keeps the last answer without a signal", async () => {
    mockProfile = row({ is_driver: true });
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles.driver).toBe(true);
    mockProfile = { data: null, error: { message: "Network request failed" } };
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles.driver).toBe(true);
  });

  it("knows who runs a store, and forgets it only when the server says so", async () => {
    mockProfile = row();
    mockStore = { data: { partner_id: "p1" }, error: null };
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles.partner).toBe(true);
    mockStore = { data: null, error: { message: "timeout" } };
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles.partner).toBe(true);
    mockStore = { data: null, error: null };
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles.partner).toBe(false);
  });

  it("a job the server took away is gone", async () => {
    useRoles.setState({ userId: "u1", roles: roles({ admin: true }) });
    mockProfile = row();
    await useRoles.getState().refresh("u1");
    expect(useRoles.getState().roles).toEqual(roles());
  });

  it("the next person on this phone starts as a customer", async () => {
    useRoles.setState({ userId: "u1", roles: roles({ driver: true }), lastMode: "driver" });
    mockProfile = { data: null, error: { message: "Network request failed" } };
    await useRoles.getState().refresh("u2");
    expect(useRoles.getState()).toMatchObject({ userId: "u2", roles: roles(), lastMode: null });
  });

  it("restores the last mode, unless the server answered first", async () => {
    mockProfile = row({ is_driver: true });
    await useRoles.getState().refresh("u1");
    useRoles.getState().remember("driver");
    await flush();
    useRoles.setState({ roles: roles(), userId: null, lastMode: null, restored: false });
    await useRoles.getState().restore();
    expect(useRoles.getState()).toMatchObject({ userId: "u1", lastMode: "driver", restored: true, roles: roles({ driver: true }) });
    useRoles.setState({ roles: roles(), userId: "u2", lastMode: null, restored: false });
    await useRoles.getState().restore();
    expect(useRoles.getState()).toMatchObject({ userId: "u2", lastMode: null, restored: true });
  });
});

describe("switching modes", () => {
  it("a customer sees no switch", async () => {
    expect((await render(<ModeSwitch current="customer" />)).queryByTestId("mode-switch")).toBeNull();
  });

  it("a driver switches in one tap, and the app remembers it", async () => {
    useRoles.setState({ userId: "u1", roles: roles({ driver: true }) });
    const view = await render(<ModeSwitch current="customer" />);
    expect(view.queryByTestId("mode-admin")).toBeNull();
    await fireEvent.press(view.getByLabelText("Switch to Drive"));
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
    expect(useRoles.getState().lastMode).toBe("driver");
  });

  it("an admin can still open Drive from Account", async () => {
    useRoles.setState({ userId: "u1", roles: roles({ admin: true }) });
    const view = await render(<ModeSwitch current="customer" />);
    await fireEvent.press(view.getByLabelText("Switch to Drive"));
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
  });
});

describe("the driver's location", () => {
  it("is never touched for a customer", async () => {
    useShift.setState({ status: "online" });
    expect((await render(<DriverPresenceHost />)).queryByText(/sharing|offers/)).toBeNull();
  });

  it("starts in Drive, and an online driver who is ordering keeps sharing", async () => {
    useRoles.setState({ roles: roles({ driver: true }) });
    const idle = await render(<DriverPresenceHost />);
    expect(idle.queryByText("sharing")).toBeNull();
    mockSegments.mockReturnValue(["(drive)", "(tabs)", "manifest"]);
    expect((await render(<DriverPresenceHost />)).getByText("sharing")).toBeOnTheScreen();
    mockSegments.mockReturnValue(["(tabs)"]);
    useShift.setState({ status: "online" });
    const ordering = await render(<DriverPresenceHost />);
    expect(ordering.getByText("sharing")).toBeOnTheScreen();
    // A trip offer reaches them there too.
    expect(ordering.getByText("offers")).toBeOnTheScreen();
  });
});
