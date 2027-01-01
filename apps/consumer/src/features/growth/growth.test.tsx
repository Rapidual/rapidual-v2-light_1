import type { ReactElement } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";

const mockRpc = jest.fn();
const mockInvoke = jest.fn();
const mockFrom = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));
jest.mock("@/lib/live", () => ({ ownerId: async () => "user-1" }));

import { OneTapReorderCard } from "./OneTapReorderCard";
import { ReferralShareSheet } from "./ReferralShareSheet";
import { PostDeliveryFeedbackModal } from "./PostDeliveryFeedbackModal";
import { forgetGrowthFlag, refreshGrowthFlag } from "./flag";
import { ClaimIntakeFlow } from "../claims/ClaimIntakeFlow";

const wrap = (node: ReactElement) => render(<ThemeProvider scheme="light">{node}</ThemeProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  forgetGrowthFlag();
});

describe("growth feature flag", () => {
  it("hides every growth surface while the flag is off", async () => {
    mockRpc.mockResolvedValue({ data: false, error: null, status: 200 });
    await refreshGrowthFlag();
    await wrap(<OneTapReorderCard />);
    expect(screen.queryByTestId("one-tap-reorder")).toBeNull();
    await wrap(<ReferralShareSheet visible onClose={() => undefined} />);
    expect(screen.queryByTestId("referral-share")).toBeNull();
    await wrap(<PostDeliveryFeedbackModal visible orderId="ord-1" onClose={() => undefined} />);
    expect(screen.queryByTestId("post-delivery-feedback")).toBeNull();
    await wrap(<ClaimIntakeFlow orderId="ord-1" />);
    expect(screen.queryByTestId("claim-intake")).toBeNull();
  });
});

describe("OneTapReorderCard", () => {
  it("shows the last completed order from live data", async () => {
    mockRpc.mockResolvedValue({ data: true, error: null, status: 200 });
    await refreshGrowthFlag();
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "ord-1",
                      stage: "delivered",
                      paid: true,
                      bag_count: 3,
                      address_id: "addr-1",
                      preferences: { detergent: "eco", fold: "standard", waterTemp: "cold", starchShirts: false, separateDelicates: false },
                      updated_at: "2026-12-23T18:00:00.000Z",
                      addresses: { id: "addr-1", label: "Home", line1: "1 Demand St", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.62, lng: -117.87 },
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    });
    await wrap(<OneTapReorderCard />);
    await waitFor(() => expect(screen.getByText("3 bags · $6 a bag")).toBeOnTheScreen());
    expect(screen.getByText("1 Demand St, Newport Beach")).toBeOnTheScreen();
    expect(screen.getByText("$18")).toBeOnTheScreen();
  });
});

describe("ReferralShareSheet", () => {
  it("shows the live code and link, with no invented counts", async () => {
    mockRpc.mockResolvedValue({ data: true, error: null, status: 200 });
    await refreshGrowthFlag();
    mockInvoke.mockResolvedValue({
      data: { ok: true, code: "ABC234", url: "https://rapidual.com/r/ABC234", giveCents: 1000, getCents: 1000, balanceCents: 0, redeemed: false, unlocked: false },
      error: null,
    });
    await wrap(<ReferralShareSheet visible onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByTestId("referral-code")).toHaveTextContent("ABC234"));
    expect(screen.getByTestId("referral-url")).toHaveTextContent("https://rapidual.com/r/ABC234");
    expect(screen.getByTestId("referral-balance")).toHaveTextContent("Credit ready: $0");
  });
});

describe("PostDeliveryFeedbackModal", () => {
  it("warns that 4 stars go to Thomas privately", async () => {
    mockRpc.mockResolvedValue({ data: true, error: null, status: 200 });
    await refreshGrowthFlag();
    await wrap(<PostDeliveryFeedbackModal visible orderId="ord-1" onClose={() => undefined} />);
    await fireEvent.press(screen.getByTestId("feedback-star-4"));
    expect(screen.getByTestId("feedback-private")).toBeOnTheScreen();
  });
});
