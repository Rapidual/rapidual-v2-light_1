import { fireEvent, render, waitFor } from "@testing-library/react-native";
const mockIn = jest.fn(), mockUp = jest.fn();
jest.mock("@/lib/auth", () => ({ signInWithEmail: (...a: unknown[]) => mockIn(...a), signUpWithEmail: (...a: unknown[]) => mockUp(...a), resendSignupEmail: jest.fn() }));
jest.mock("@/components/SocialButtons", () => ({ SocialButtons: () => null }));
import Login from "../app/(auth)/login";
import Signup from "../app/(auth)/signup";

beforeEach(() => { mockIn.mockReset().mockResolvedValue(undefined); mockUp.mockReset().mockResolvedValue({ session: {} }); });

it("logs in from the keyboard's own button", async () => {
  const view = await render(<Login />);
  await fireEvent.changeText(view.getByTestId("login-email"), "sam@local.test ");
  await fireEvent.changeText(view.getByTestId("login-password"), "correct horse");
  expect(view.getByTestId("login-email").props.returnKeyType).toBe("next");
  await fireEvent(view.getByTestId("login-password"), "submitEditing");
  await waitFor(() => expect(mockIn).toHaveBeenCalledWith("sam@local.test", "correct horse"));
});

it("makes an account from the keyboard's own button", async () => {
  const view = await render(<Signup />);
  await fireEvent.changeText(view.getByTestId("signup-name"), "Nora Test");
  await fireEvent.changeText(view.getByTestId("signup-email"), "nora@local.test");
  await fireEvent.changeText(view.getByTestId("signup-password"), "correct horse");
  await fireEvent(view.getByTestId("signup-password"), "submitEditing");
  await waitFor(() => expect(mockUp).toHaveBeenCalledWith("nora@local.test", "correct horse", "Nora Test"));
});
