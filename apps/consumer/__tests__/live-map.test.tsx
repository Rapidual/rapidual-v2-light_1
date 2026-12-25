import { act, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Text } from "react-native";
import { arrivalWords } from "@/data/arrival";
import { signalWords } from "@/components/map/LiveMap";
import { GLIDE_MS, useGlide } from "@/components/map/useGlide";
import { useLiveSpot } from "@/hooks/useLiveSpot";

const NOON = 12 * 60;

describe("when the driver gets there", () => {
  it("counts down only while they drive to this door, from the engine's time", () => {
    expect(arrivalWords(NOON + 12, NOON, true)).toEqual({ value: "12 min", detail: "Around 12:10 PM", counting: true });
    expect(arrivalWords(NOON + 11.2, NOON, true)?.value).toBe("12 min");
    expect(arrivalWords(NOON + 12, NOON, false)).toEqual({ value: "About 12:10 PM", detail: null, counting: false });
    expect(arrivalWords(NOON + 200, NOON, true)?.value).toBe("About 3:20 PM");
  });
  it("never goes negative, and says nothing without a time", () => {
    expect(arrivalWords(NOON - 3, NOON, true)).toEqual({ value: "Any minute now", detail: null, counting: true });
    expect(arrivalWords(null, NOON, true)).toBeNull();
  });
});

describe("losing the signal", () => {
  const A = { lat: 33.6, lng: -117.9 };
  function Probe({ trip, at, ok }: { trip: string | null; at: typeof A | null; ok: boolean }) {
    const s = useLiveSpot(trip, at, ok);
    return <Text testID="p">{`${s.signal} ${s.spot?.lat ?? "-"}`}</Text>;
  }
  const says = (t: string) => expect(screen.getByTestId("p")).toHaveTextContent(t);
  it("keeps the last spot, says whose phone is quiet, and never calls it live", async () => {
    const view = await render(<Probe trip="1" at={null} ok />);
    says("none -");
    await view.rerender(<Probe trip="1" at={A} ok />); says("live 33.6");
    await view.rerender(<Probe trip="1" at={null} ok />); says("driver_quiet 33.6");
    await view.rerender(<Probe trip="1" at={A} ok={false} />); says("phone_quiet 33.6");
    await view.rerender(<Probe trip="2" at={null} ok />); says("none -");
  });
  it("is said in words", () => {
    const seenAt = Date.parse("2026-12-28T20:12:00Z");
    expect(signalWords({ spot: A, signal: "driver_quiet", seenAt }, "Dana", true)).toBe("Dana's phone lost signal. This is from 12:12 PM.");
    expect(signalWords({ spot: A, signal: "phone_quiet", seenAt }, "Dana", true)).toBe("You're offline. This is from 12:12 PM.");
    expect(signalWords({ spot: null, signal: "phone_quiet", seenAt: null }, "Dana", true)).toBe("You're offline.");
    expect(signalWords({ spot: null, signal: "driver_quiet", seenAt: null }, "your driver", true)).toBe("Your driver's phone lost signal.");
  });
});

describe("the dot", () => {
  function Dot({ lat, still = false }: { lat: number; still?: boolean }) {
    const at = useGlide({ lat, lng: -117.9 }, still);
    return <Text testID="d">{at?.lat.toFixed(5)}</Text>;
  }
  const lat = () => Number(screen.getByTestId("d").props.children);
  const motion = (reduce: boolean) => jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduce);
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it("drives to the next position instead of jumping", async () => {
    motion(false);
    jest.useFakeTimers();
    const view = await render(<Dot lat={33.6} />);
    await act(async () => { await Promise.resolve(); });
    await view.rerender(<Dot lat={33.604} />);
    await act(async () => { jest.advanceTimersByTime(GLIDE_MS / 2); });
    expect(lat()).toBeGreaterThan(33.601);
    expect(lat()).toBeLessThan(33.603);
    await act(async () => { jest.advanceTimersByTime(GLIDE_MS); });
    expect(lat()).toBe(33.604);
  });
  it("goes straight there after a gap, when it's old, and when the phone asks for less motion", async () => {
    motion(false);
    const view = await render(<Dot lat={33.6} />);
    await act(async () => { await Promise.resolve(); });
    await view.rerender(<Dot lat={33.7} />);
    expect(lat()).toBe(33.7);
    await view.rerender(<Dot lat={33.701} still />);
    expect(lat()).toBe(33.701);
  });
  it("doesn't animate for someone who turned motion off", async () => {
    motion(true);
    const view = await render(<Dot lat={33.6} />);
    await act(async () => { await Promise.resolve(); });
    await view.rerender(<Dot lat={33.604} />);
    expect(lat()).toBe(33.604);
  });
});
