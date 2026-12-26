import { act, renderHook } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { useSplash } from "@/lib/splash";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(() => Promise.resolve()) }));
const hide = SplashScreen.hideAsync as jest.Mock;
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
beforeEach(() => { jest.useFakeTimers(); hide.mockClear(); });
afterEach(() => jest.useRealTimers());

it("keeps the launch picture up until there's a real screen under it", async () => {
  const { rerender } = await renderHook(({ known, first }: { known: boolean; first: boolean }) => useSplash(known, first), { initialProps: { known: false, first: true } });
  await wait(3000);
  expect(hide).not.toHaveBeenCalled();
  // They're known, but Home isn't up yet. This is where the empty page used to flash.
  await rerender({ known: true, first: true });
  await wait(100);
  expect(hide).not.toHaveBeenCalled();
  await rerender({ known: true, first: false });
  await wait(50);
  expect(hide).toHaveBeenCalled();
});

it("never leaves someone stuck at it", async () => {
  await renderHook(() => useSplash(true, true));
  await wait(400);
  expect(hide).toHaveBeenCalled();
});
