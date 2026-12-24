import { fireEvent, render } from "@testing-library/react-native";
import { Platform } from "react-native";

const mockApple = jest.fn();
const mockInvoke = jest.fn();
let mockUser: Record<string, unknown> = {};
jest.mock("expo-apple-authentication", () => ({ isAvailableAsync: async () => true, signInAsync: (...a: unknown[]) => mockApple(...a), AppleAuthenticationScope: {} }));
jest.mock("@/lib/push", () => ({ unregisterCurrentPushToken: jest.fn() }));
jest.mock("@/lib/deletionPreview", () => ({ loadActiveDeletion: async () => null }));
jest.mock("@/lib/wipeAccount", () => ({ clearLocalAccountData: jest.fn() }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useNavigation: () => ({ addListener: () => () => undefined, setOptions: jest.fn() }),
}));
jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: mockUser } } }) },
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
  },
}));

import DeleteAccount from "../app/delete-account";

const APPLE = { app_metadata: { provider: "apple", providers: ["apple"] }, identities: [{ provider: "apple" }] };
const EMAIL = { app_metadata: { provider: "email", providers: ["email"] }, identities: [{ provider: "email" }] };
const PLATFORM = Platform.OS;

beforeEach(() => { mockApple.mockReset(); mockInvoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null }); Platform.OS = "ios"; });
afterAll(() => { Platform.OS = PLATFORM; });

async function tapDelete() {
  const view = await render(<DeleteAccount />);
  await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
  await fireEvent.press(view.getByTestId("delete-account-delete"));
  return view;
}

it("an Apple account confirms with Apple, and the server gets the new code", async () => {
  mockUser = APPLE;
  mockApple.mockResolvedValue({ authorizationCode: "one-time-code" });
  const view = await tapDelete();
  expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
  expect(mockInvoke.mock.calls).toEqual([["delete-account", { body: { confirm: "DELETE", authorizationCode: "one-time-code" } }]]);
});

it("an account linked to Apple after signing up by email is asked too", async () => {
  mockUser = { ...EMAIL, identities: [{ provider: "email" }, { provider: "apple" }] };
  mockApple.mockResolvedValue({ authorizationCode: "one-time-code" });
  await tapDelete();
  expect(mockApple).toHaveBeenCalledTimes(1);
});

it("closing Apple's prompt deletes nothing and says so", async () => {
  mockUser = APPLE;
  mockApple.mockRejectedValue(Object.assign(new Error("canceled"), { code: "ERR_REQUEST_CANCELED" }));
  const view = await tapDelete();
  expect(await view.findByText("Nothing was deleted. Confirm with Apple to delete your account.")).toBeOnTheScreen();
  expect(mockInvoke).not.toHaveBeenCalled();
  mockApple.mockResolvedValue({ authorizationCode: "second-code" });
  await fireEvent.press(view.getByTestId("delete-account-try-again"));
  expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
  expect(mockInvoke).toHaveBeenCalledWith("delete-account", { body: { confirm: "DELETE", authorizationCode: "second-code" } });
});

it("a broken Apple prompt does not trap the account. The server uses the token from sign-in", async () => {
  mockUser = APPLE;
  mockApple.mockRejectedValue(new Error("unknown"));
  const view = await tapDelete();
  expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
  expect(mockInvoke).toHaveBeenCalledWith("delete-account", { body: { confirm: "DELETE" } });
});

it.each([["an email account on iPhone", EMAIL, "ios"], ["an Apple account on Android", APPLE, "android"]] as const)(
  "%s is not asked", async (_name, user, os) => {
    mockUser = user;
    Platform.OS = os;
    const view = await tapDelete();
    expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
    expect(mockApple).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith("delete-account", { body: { confirm: "DELETE" } });
  });
