import { act, renderHook } from "@testing-library/react-native";

const mockStatus: { current: unknown } = { current: null };
jest.mock("expo-router", () => ({ useFocusEffect: () => undefined }));
jest.mock("@/hooks/useOnDemand", () => ({ useOnDemandStatus: () => ({ status: mockStatus.current, refresh: jest.fn() }), useActiveJob: () => ({ job: null, driver: null, refresh: jest.fn() }) }));
import { useHomeNow } from "@/hooks/useHomeNow";
import { rememberNow, useLastHome } from "@/lib/lastHome";

beforeEach(() => { mockStatus.current = null; rememberNow(null); });
afterEach(() => jest.useRealTimers());

it("keeps the spot for Pick up now while the server is asked, so the rest of Home doesn't jump", async () => {
  rememberNow(181);
  const { result, rerender } = await renderHook(() => useHomeNow(true, "a"));
  expect(result.current.hold).toBe(181);
  mockStatus.current = { open: true, terms: { minBags: 1 } };
  await rerender({});
  expect(result.current).toMatchObject({ hold: null, terms: { minBags: 1 } });
});

it("gives the spot up when it's off, and next time too", async () => {
  rememberNow(181);
  mockStatus.current = { open: false, terms: null };
  const { result } = await renderHook(() => useHomeNow(true, "a"));
  expect(result.current.hold).toBeNull();
  expect(useLastHome.getState().nowHeight).toBeNull();
});

it("doesn't hold an empty space for long when nobody answers", async () => {
  jest.useFakeTimers();
  rememberNow(181);
  const { result } = await renderHook(() => useHomeNow(true, "a"));
  await act(async () => { await jest.advanceTimersByTimeAsync(4_000); });
  expect(result.current.hold).toBeNull();
});
