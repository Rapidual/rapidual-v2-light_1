import { render } from "@testing-library/react-native";
import { canDrive, mayUse, NO_ROLES } from "@/lib/modes";
import { useRoles } from "@/store/roles";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn() }) }));

import DriverTab from "../app/(tabs)/driver";

const roles = (over = {}) => ({ ...NO_ROLES, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  useRoles.setState({ roles: roles(), userId: "u1", asking: false, lastMode: null, restored: true });
});

describe("who can open Drive", () => {
  it("is a driver or an admin, and never an ordinary customer", () => {
    expect(canDrive(roles())).toBe(false);
    expect(canDrive(roles({ driver: true }))).toBe(true);
    expect(canDrive(roles({ admin: true }))).toBe(true);
    expect(mayUse("driver", roles({ washhq: true }))).toBe(false);
  });
});

describe("the Driver tab", () => {
  it("sends a driver into Drive", async () => {
    useRoles.setState({ roles: roles({ driver: true }) });
    await render(<DriverTab />);
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
    expect(useRoles.getState().lastMode).toBe("driver");
  });

  it("sends an admin into Drive", async () => {
    useRoles.setState({ roles: roles({ admin: true }) });
    await render(<DriverTab />);
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
  });

  it("sends a customer back to ordering", async () => {
    await render(<DriverTab />);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    expect(useRoles.getState().lastMode).toBeNull();
  });

  it("opens Drive from the phone's last answer, without waiting on the server", async () => {
    useRoles.setState({ roles: roles({ driver: true }), asking: true, restored: true });
    await render(<DriverTab />);
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
  });

  it("waits until the phone has read who this account is", async () => {
    useRoles.setState({ roles: roles({ driver: true }), restored: false });
    await render(<DriverTab />);
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
