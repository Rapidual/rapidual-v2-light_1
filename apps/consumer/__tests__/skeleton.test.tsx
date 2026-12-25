import { AccessibilityInfo, Animated } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { Skeleton, ThemeProvider } from "@rapidual/ui";

jest.mock("expo-router", () => ({ useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => false }), Redirect: () => null }));
import { LoadState } from "@/components/LoadState";
import GalleryRoute from "../app/gallery";

const show = (el: React.ReactElement) => render(<ThemeProvider scheme="light">{el}</ThemeProvider>);
afterEach(() => jest.restoreAllMocks());

it("says what's loading to VoiceOver, and writes nothing on screen", async () => {
  const view = await show(<LoadState status="loading" what="your orders" onRetry={jest.fn()} testID="orders" />);
  expect(view.getByTestId("orders-loading")).toHaveProp("accessibilityLabel", "Loading your orders");
  expect(view.queryByText(/./)).toBeNull();
});

it.each([[true, 0], [false, 1]])("with less motion set to %s, it loops %i times", async (reduce, loops) => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduce);
  const loop = jest.spyOn(Animated, "loop").mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as unknown as Animated.CompositeAnimation);
  await show(<Skeleton label="Loading" />);
  await act(async () => undefined);
  expect(loop).toHaveBeenCalledTimes(loops);
});

it("the gallery draws every part in every look", async () => {
  const view = await show(<GalleryRoute />);
  for (const look of ["dark", "driver", "light"]) {
    await fireEvent.press(view.getByTestId(`gallery-look-${look}`));
    expect(view.getByText("Loading, empty, and broken")).toBeOnTheScreen();
  }
  await fireEvent.press(view.getByTestId("gallery-ask"));
  expect(view.getByText("Yes, cancel")).toBeOnTheScreen();
});
