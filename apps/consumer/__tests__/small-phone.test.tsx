import { render, renderHook, screen } from "@testing-library/react-native";
import { useLargeText } from "@rapidual/ui";
import Welcome from "../app/(auth)/welcome";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/components/SocialButtons", () => ({ SocialButtons: () => null }));
let mockSize = { width: 393, height: 852, scale: 3, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => mockSize }));

const stacks = async (width: number, fontScale: number) => { mockSize = { width, height: 700, scale: 2, fontScale }; return (await renderHook(useLargeText)).result.current; };
it("stacks what's side by side sooner on a narrow phone, and never at the usual text size", async () => {
  expect(await stacks(375, 1)).toBe(false);
  expect(await stacks(375, 1.353)).toBe(true);
  expect(await stacks(393, 1.353)).toBe(false);
  expect(await stacks(393, 1.643)).toBe(true);
});

/** Which comes first on the page: the way in, or the reasons to. */
const signUpFirst = async (height: number) => {
  mockSize = { width: 375, height, scale: 2, fontScale: 1 };
  const page = JSON.stringify((await render(<Welcome />)).toJSON());
  expect(screen.getByTestId("welcome-signup")).toBeOnTheScreen();
  expect(page).toContain("Pay after we count");
  return page.indexOf("welcome-signup") < page.indexOf("Pay after we count");
};
it("puts the ways in first on an iPhone SE, and on an iPad running the iPhone app", async () => {
  expect(await signUpFirst(667)).toBe(true);
  expect(await signUpFirst(852)).toBe(false);
});
