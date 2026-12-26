/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveTrackPortal } from "../components/LiveTrackPortal";

vi.mock("../lib/liveTrack", async () => {
  const actual = await vi.importActual<typeof import("../lib/liveTrack")>("../lib/liveTrack");
  return {
    ...actual,
    lookupLiveTrack: vi.fn(async () => ({ status: "disabled" })),
  };
});

afterEach(() => {
  cleanup();
});

describe("live track portal", () => {
  it("explains a feature-flag-off state without inventing an order", async () => {
    render(<LiveTrackPortal token="rdl1.abcdefghijklmnopqrstuvwxyz0123456789ABCDE.abcdefghijklmnopqrstuvwxyz0123456789ABCDE" />);
    expect(await screen.findByRole("heading", { name: "Public tracking is not open yet" })).toBeTruthy();
    expect(screen.queryByText("Sample order")).toBeNull();
  });
});
