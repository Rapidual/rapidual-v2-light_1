import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import type { User } from "@supabase/supabase-js";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));
type Reply = { data?: unknown; error: unknown };
const mockAuth = {
  signUp: jest.fn(async (_a: unknown): Promise<Reply> => ({ data: { session: {}, user: {} }, error: null })),
  signInWithPassword: jest.fn(async (_a: unknown): Promise<Reply> => ({ error: null })),
  resetPasswordForEmail: jest.fn(async (_a: string): Promise<Reply> => ({ error: null })),
  verifyOtp: jest.fn(async (_a: unknown): Promise<Reply> => ({ error: null })),
  updateUser: jest.fn(async (_a: unknown): Promise<Reply> => ({ error: null })),
  signOut: jest.fn(async (_a?: unknown): Promise<Reply> => ({ error: null })),
  signInWithIdToken: jest.fn(async (_a: unknown): Promise<Reply> => ({ data: { user: { id: "u1", user_metadata: {} } }, error: null })),
};
const mockUpdate = jest.fn((_row: unknown): Reply => ({ data: [{ id: "u1" }], error: null }));
const mockRead = jest.fn(async (): Promise<Reply> => ({ data: { full_name: "Casey", phone: "+17145550100" }, error: null }));
jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: new Proxy({}, { get: (_t, name: string) => (a: unknown) => (mockAuth as unknown as Record<string, (a: unknown) => unknown>)[name]!(a) }),
    functions: { invoke: async () => ({}) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => mockRead() }) }),
      update: (row: unknown) => ({ eq: () => ({ select: async () => mockUpdate(row), is: async () => mockUpdate(row) }) }),
    }),
  },
}));
const mockApple = jest.fn(async (): Promise<unknown> => ({ identityToken: "t", fullName: { givenName: "Ada", familyName: "Lovelace" } }));
jest.mock("expo-apple-authentication", () => ({ isAvailableAsync: async () => false, signInAsync: () => mockApple(), AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 } }));

import Login from "../app/(auth)/login";
import Reset from "../app/(auth)/reset";
import Signup from "../app/(auth)/signup";
import MyDetails from "../app/my-details";
import Onboarding from "../app/onboarding";
import { signInWithApple } from "@/lib/auth";
import { authProblem } from "@/lib/authErrors";
import { isBrandNew } from "@/lib/details";
import { useAddressDraft } from "@/store/addressDraft";
import { useSession } from "@/store/session";

const show = (el: React.ReactElement) => render(<ThemeProvider scheme="light">{el}</ThemeProvider>);
const user = (over: Partial<User> = {}): User => ({ id: "u1", email: "casey@example.test", app_metadata: {}, user_metadata: { full_name: "Casey Customer" }, aud: "authenticated", created_at: new Date().toISOString(), ...over });
beforeEach(() => { jest.clearAllMocks(); mockParams = {}; useSession.setState({ user: user(), holding: false }); });

describe("signing up", () => {
  it("points at each empty answer, and never shows the server's words", async () => {
    const view = await show(<Signup />);
    await fireEvent.press(view.getByTestId("signup-submit"));
    for (const words of ["Enter your name", "Enter your whole email address", "Use at least 8 characters"]) expect(view.getByText(words)).toBeOnTheScreen();
    expect(mockAuth.signUp).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId("signup-name"), "Casey");
    await fireEvent.changeText(view.getByTestId("signup-email"), " casey@example.test ");
    await fireEvent.changeText(view.getByTestId("signup-password"), "long enough");
    mockAuth.signUp.mockResolvedValueOnce({ data: {}, error: { code: "user_already_exists", message: "User already registered" } });
    await fireEvent.press(view.getByTestId("signup-submit"));
    expect(await view.findByText("You already have an account with that email. Log in instead.")).toBeOnTheScreen();
    mockAuth.signUp.mockResolvedValueOnce({ data: { session: null }, error: null });
    await fireEvent.press(view.getByTestId("signup-submit"));
    expect(await view.findByText("We sent a link to casey@example.test. Open it, then log in.")).toBeOnTheScreen();
  });

  it("links the terms and the privacy policy", async () => {
    const view = await show(<Signup />);
    expect(view.getByTestId("legal-terms")).toBeOnTheScreen();
    expect(view.getByTestId("legal-privacy")).toBeOnTheScreen();
  });

  it("keeps the name Apple gives only once", async () => {
    await signInWithApple();
    expect(mockAuth.updateUser).toHaveBeenCalledWith({ data: { full_name: "Ada Lovelace" } });
    expect(mockUpdate).toHaveBeenCalledWith({ full_name: "Ada Lovelace" });
    jest.clearAllMocks();
    mockApple.mockResolvedValueOnce({ identityToken: "t", fullName: null });
    await signInWithApple();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

it("says what went wrong in words, for every kind of error", () => {
  expect(authProblem({ code: "invalid_credentials", message: "Invalid login credentials" })).toContain("don't match");
  expect(authProblem({ name: "AuthRetryableFetchError", message: "{}" })).toContain("offline");
  expect(authProblem(new Error("duplicate key value violates unique constraint"), "Try again.")).toBe("Try again.");
  expect(authProblem(null)).toBe("That didn't work. Try again.");
});

describe("a forgotten password", () => {
  it("carries the email over from logging in", async () => {
    const view = await show(<Login />);
    await fireEvent.changeText(view.getByTestId("login-email"), "casey@example.test");
    await fireEvent.press(view.getByTestId("login-forgot"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/(auth)/reset", params: { email: "casey@example.test" } });
  });

  it("doesn't say whether the account exists, uses the code once, and signs out other phones", async () => {
    mockParams = { email: "casey@example.test" };
    const view = await show(<Reset />);
    await fireEvent.press(view.getByTestId("reset-send"));
    expect(await view.findByText("If casey@example.test has an account, a code is on its way.")).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("reset-code"), "123 456");
    await fireEvent.changeText(view.getByTestId("reset-password"), "old password");
    mockAuth.updateUser.mockResolvedValueOnce({ error: { code: "same_password" } });
    await fireEvent.press(view.getByTestId("reset-save"));
    expect(await view.findByText("That's your old password. Choose a new one.")).toBeOnTheScreen();
    expect(mockAuth.verifyOtp).toHaveBeenCalledWith({ email: "casey@example.test", token: "123456", type: "recovery" });
    // Signed in by the code, and still held on this page.
    expect(useSession.getState().holding).toBe(true);
    expect(view.queryByTestId("reset-code")).toBeNull();
    await fireEvent.changeText(view.getByTestId("reset-password"), "new password");
    await fireEvent.press(view.getByTestId("reset-save"));
    await waitFor(() => expect(useSession.getState().holding).toBe(false));
    expect(mockAuth.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("signs them back out if they leave before choosing a password", async () => {
    mockParams = { email: "casey@example.test" };
    const view = await show(<Reset />);
    await fireEvent.press(view.getByTestId("reset-send"));
    await fireEvent.changeText(await view.findByTestId("reset-code"), "123456");
    await fireEvent.changeText(view.getByTestId("reset-password"), "old password");
    mockAuth.updateUser.mockResolvedValueOnce({ error: { code: "weak_password" } });
    await fireEvent.press(view.getByTestId("reset-save"));
    await view.findByTestId("reset-error");
    await view.unmount();
    await waitFor(() => expect(useSession.getState().holding).toBe(false));
    expect(mockAuth.signOut).toHaveBeenCalled();
  });
});

describe("the first screen", () => {
  it("shows once, however they signed up", () => {
    const made = "2026-12-24T12:00:00Z", now = Date.parse("2026-12-24T12:00:30Z");
    expect(isBrandNew(user({ created_at: made, last_sign_in_at: "2026-12-24T12:00:01Z" }), now)).toBe(true);
    expect(isBrandNew(user({ created_at: made, last_sign_in_at: "2026-12-24T12:05:00Z" }), Date.parse("2026-12-24T12:05:01Z"))).toBe(false);
    expect(isBrandNew(user({ created_at: "2026-11-01T00:00:00Z", last_sign_in_at: made }), now)).toBe(false);
  });

  it("goes straight to the address, then booking, and asks a name only when we have none", async () => {
    const view = await show(<Onboarding />);
    expect(view.queryByTestId("onboarding-name")).toBeNull();
    await fireEvent.press(view.getByTestId("onboarding-next"));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith("/address/search");
    expect(useAddressDraft.getState().intent).toBe("book");
    useSession.setState({ user: user({ user_metadata: {} }) });
    const nameless = await show(<Onboarding />);
    await fireEvent.press(nameless.getByTestId("onboarding-next"));
    expect(nameless.getByText("Enter your name")).toBeOnTheScreen();
  });

  it("doesn't move on when the phone didn't save, and says so plainly", async () => {
    const view = await show(<Onboarding />);
    await fireEvent.changeText(view.getByTestId("onboarding-phone"), "(714) 555-0100");
    mockUpdate.mockReturnValueOnce({ data: null, error: { message: "permission denied for table profiles" } });
    await fireEvent.press(view.getByTestId("onboarding-next"));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("onboarding-next"));
    expect(mockUpdate).toHaveBeenLastCalledWith({ full_name: "Casey Customer", phone: "7145550100" });
  });
});

describe("your details", () => {
  it("shows what we have, takes a phone off, and retries when it didn't load", async () => {
    const view = await show(<MyDetails />);
    expect((await view.findByTestId("details-phone")).props.value).toBe("(714) 555-0100");
    await fireEvent.changeText(view.getByTestId("details-phone"), "");
    await fireEvent.press(view.getByTestId("details-save"));
    expect(mockUpdate).toHaveBeenCalledWith({ full_name: "Casey", phone: null });
    mockRead.mockResolvedValueOnce({ data: null, error: { message: "x" } });
    const broken = await show(<MyDetails />);
    await fireEvent.press(await broken.findByTestId("details-retry"));
    expect(await broken.findByTestId("details-name")).toBeOnTheScreen();
  });
});
