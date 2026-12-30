import { SUPPORT_EMAIL, SUPPORT_PHONE } from "@rapidual/shared";
import { describe, expect, it } from "vitest";
import { buildTrackingViewModel, viewModelLeaksPii } from "./viewModel.ts";

describe("tracking view-model", () => {
  it("builds a laundry model with redacted identity and coming-soon impact", () => {
    const model = buildTrackingViewModel({
      kind: "laundry",
      stage: "at_washhq",
      customerName: "Jane Marie Smith",
      address: { line1: "123 Secret Street", city: "Irvine", zip: "92618" },
      bagCount: 2,
      bagCustody: "washing",
      driverName: "Alex Rivera",
      etaLabel: "2:10–2:40 PM",
      sustainability: {
        washHqTelemetryPresent: false,
        washHqConfirmed: false,
        telemetryEnabled: false,
        depotPlaceholder: true,
        milesSaved: 9,
        co2Kg: 3,
      },
    });
    expect(model.recipientName).toBe("Jane S.");
    expect(model.addressLabel).toBe("Irvine 92618");
    expect(model.driverFirstName).toBe("Alex");
    expect(model.washHqBadge).toBe("2 bags · Washing");
    expect(model.timeline.find((step) => step.id === "washhq_intake")?.state).toBe("now");
    expect(model.sustainability.status).toBe("coming_soon");
    expect(model.sustainability.milesSaved).toBeNull();
    expect(model.support.phone).toBe(SUPPORT_PHONE);
    expect(model.support.email).toBe(SUPPORT_EMAIL);
    expect(model.support.guarantee).toMatch(/48-hour/);
    expect(
      viewModelLeaksPii(model, { phone: "7145550199", email: "jane@example.com", street: "123 Secret Street" }),
    ).toBe(false);
  });

  it("builds a retail model and hides the proof photo until delivery", () => {
    const live = buildTrackingViewModel({
      kind: "shop",
      shopState: "confirmed",
      shopDelivery: "on_the_way",
      customerName: "Sam Lee",
      address: { city: "Costa Mesa", zip: "92627" },
      proofPhotoUrl: "https://example.test/pod.jpg",
    });
    expect(live.statusLabel).toBe("Out for delivery");
    expect(live.proofOfDeliveryUrl).toBeNull();
    expect(live.canRate).toBe(false);

    const delivered = {
      kind: "retail",
      retailStatus: "delivered",
      customerName: "Sam Lee",
      address: { city: "Costa Mesa", zip: "92627" },
      proofPhotoUrl: "https://example.test/pod.jpg",
    } as const;
    // The photo is of their door. A link that hides the street hides it too.
    expect(buildTrackingViewModel(delivered).proofOfDeliveryUrl).toBeNull();
    const done = buildTrackingViewModel({ ...delivered, addressAuthorized: true });
    expect(done.delivered).toBe(true);
    expect(done.canRate).toBe(true);
    expect(done.proofOfDeliveryUrl).toBe("https://example.test/pod.jpg");
  });
});
