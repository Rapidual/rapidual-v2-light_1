import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import Login from "../app/(auth)/login";
import Reset from "../app/(auth)/reset";
import Signup from "../app/(auth)/signup";
import { authProblem, emailProblem, needsACall } from "@/lib/authErrors";

const mockAuth = { signUpWithEmail: jest.fn(), resendSignupEmail: jest.fn(), sendResetCode: jest.fn() };
jest.mock("@/lib/auth", () => ({
  signUpWithEmail: (...a: unknown[]) => mockAuth.signUpWithEmail(...a),
  resendSignupEmail: (...a: unknown[]) => mockAuth.resendSignupEmail(...a),
  sendResetCode: (...a: unknown[]) => mockAuth.sendResetCode(...a),
  signInWithEmail: jest.fn(), resetPassword: jest.fn(), signOut: jest.fn(async () => undefined),
  isAppleAuthAvailable: async () => false, signInWithApple: jest.fn(), signInWithGoogle: jest.fn(),
}));

/** What supabase-js throws when no email service is connected. Seen against a real server: the reason is gone, the number stays. */
const DOWN = { name: "AuthRetryableFetchError", status: 500, message: "{}" };
const NOT_ALLOWED = { name: "AuthApiError", status: 400, code: "email_address_not_authorized", message: "Email address cannot be used as it is not authorized" };
const WORDS = "We can't send email right now. Call us and we'll get you in.";
beforeEach(() => Object.values(mockAuth).forEach((f) => f.mockReset()));

it.each([DOWN, NOT_ALLOWED])("knows when our email is the problem", (e) => {
  expect(needsACall(e)).toBe(true);
  expect(emailProblem(e, "x")).toBe(WORDS);
});
it("a struggling server isn't called offline", () => {
  // Logging in sends no email, so it never blames one.
  expect(authProblem(DOWN)).toMatch(/on our side/);
  expect(authProblem({ name: "AuthRetryableFetchError", status: 503, message: "{}" })).toMatch(/on our side/);
  expect(authProblem({ name: "AuthRetryableFetchError", status: 0, message: "Network request failed" })).toMatch(/offline/);
  expect(needsACall({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(false);
});

it("a reset with no email says so, and the number is right there", async () => {
  const dial = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  mockAuth.sendResetCode.mockRejectedValue(DOWN);
  const view = await render(<Reset />);
  await fireEvent.changeText(view.getByTestId("reset-email"), "casey@example.com");
  await fireEvent.press(view.getByTestId("reset-send"));
  await waitFor(() => expect(view.getByTestId("reset-error")).toHaveTextContent(WORDS));
  expect(view.getByText(`Call ${SUPPORT_PHONE}`)).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("reset-support"));
  expect(dial).toHaveBeenCalledWith(SUPPORT_TEL_URL);
});

it("a sign-up with no email says so too", async () => {
  mockAuth.signUpWithEmail.mockRejectedValue(DOWN);
  const view = await render(<Signup />);
  await fireEvent.changeText(view.getByTestId("signup-name"), "Casey");
  await fireEvent.changeText(view.getByTestId("signup-email"), "casey@example.com");
  await fireEvent.changeText(view.getByTestId("signup-password"), "long enough");
  expect(view.queryByTestId("signup-call")).toBeNull();
  await fireEvent.press(view.getByTestId("signup-submit"));
  await waitFor(() => expect(view.getByTestId("signup-error")).toHaveTextContent(WORDS));
  expect(view.getByTestId("signup-call")).toBeOnTheScreen();
});

it("a link that never came can be sent again", async () => {
  mockAuth.signUpWithEmail.mockResolvedValue({ session: null });
  mockAuth.resendSignupEmail.mockResolvedValue(undefined);
  const view = await render(<Signup />);
  await fireEvent.changeText(view.getByTestId("signup-name"), "Casey");
  await fireEvent.changeText(view.getByTestId("signup-email"), "casey@example.com");
  await fireEvent.changeText(view.getByTestId("signup-password"), "long enough");
  await fireEvent.press(view.getByTestId("signup-submit"));
  await fireEvent.press(await view.findByTestId("signup-resend"));
  await waitFor(() => expect(view.getByTestId("signup-resend-note")).toBeOnTheScreen());
  expect(mockAuth.resendSignupEmail).toHaveBeenCalledWith("casey@example.com");
  expect(view.getByTestId("signup-support")).toBeOnTheScreen();
});

it("the log in screen has the number too", async () => {
  const view = await render(<Login />);
  expect(view.getByLabelText(/Can't get in\? Call Rapidual support.*8 AM to 8 PM, every day/)).toBeOnTheScreen();
});
