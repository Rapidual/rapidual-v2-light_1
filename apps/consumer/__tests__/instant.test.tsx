import { act, renderHook, waitFor } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockTrack = jest.fn();
jest.mock("@/data/track", () => ({ ...jest.requireActual("@/data/track"), fetchTrack: (id: string) => mockTrack(id) }));
jest.mock("@/lib/orderChannel", () => ({ watchOrder: () => () => undefined }));

import { readyTrack, useTrackedOrder } from "@/hooks/useTrackedOrder";
import { forgetSeen, see, seen } from "@/lib/seen";
import { rememberHome, useLastHome } from "@/lib/lastHome";

beforeEach(() => { jest.resetAllMocks(); forgetSeen(); });

it("remembers for ten minutes, and nothing after sign-out", () => {
  jest.useFakeTimers();
  see("a", 1);
  expect(seen("a")).toBe(1);
  jest.advanceTimersByTime(11 * 60_000);
  expect(seen("a")).toBeUndefined();
  see("b", 2); forgetSeen();
  expect(seen("b")).toBeUndefined();
  jest.useRealTimers();
});

it("Track opens on the order it already has, and asks for the newest", async () => {
  mockTrack.mockResolvedValue({ status: "ready", order: { id: "o1", stage: "scheduled", routeId: "", pickup: null, back: null } });
  await readyTrack("o1");
  mockTrack.mockResolvedValue({ status: "ready", order: { id: "o1", stage: "picked_up", routeId: "", pickup: null, back: null } });
  const first: string[] = [];
  const track = await renderHook(() => { const t = useTrackedOrder("o1"); first.push(t.order?.stage ?? t.status); return t; });
  expect(first[0]).toBe("scheduled");
  await waitFor(() => expect(track.result.current.order?.stage).toBe("picked_up"));
});

it("keeps one person's address, and lets go of it when there isn't one", () => {
  const home = { status: "ready" as const, id: "a", label: "Home", line1: "1 Test Way", lat: 1, lng: 2 };
  rememberHome("u1", home);
  expect(useLastHome.getState()).toMatchObject({ userId: "u1", home });
  rememberHome("u1", { status: "error" });
  expect(useLastHome.getState().home).toEqual(home);
  rememberHome("u1", { status: "empty" });
  expect(useLastHome.getState().home).toBeNull();
});
