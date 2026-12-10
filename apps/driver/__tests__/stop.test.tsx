import { fireEvent, render } from "@testing-library/react-native";
import type { ManifestStop } from "@rapidual/shared";

const mockCompleteStop = jest.fn(async () => null);
const stop: ManifestStop = {
  id: "stop-priya",
  seq: 1,
  kind: "laundry_pickup",
  customerName: "Priya S.",
  address: "612 N Flower St",
  lat: 33.74,
  lng: -117.84,
  status: "active",
  stopStatus: "pending",
  bagCount: 2,
  orderId: "11111111-1111-4111-8111-111111111111",
};

const mockOps = {
  manifest: { stops: [stop] },
  world: { stops: [{ id: stop.id, orderId: stop.orderId, kind: "laundry_pickup" }], bags: [] },
  scanStop: jest.fn(async () => null),
  startStop: jest.fn(async () => null),
  completeStop: mockCompleteStop,
  markException: jest.fn(async () => null),
  saveProof: jest.fn(async () => {}),
};

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ id: "stop-priya" }),
}));

jest.mock("@/store/manifest", () => ({
  useOps: (select: (state: typeof mockOps) => unknown) => select(mockOps),
}));

jest.mock("@/lib/photos", () => ({
  capturePhoto: jest.fn(async () => null),
  uploadCustody: jest.fn(async () => null),
}));

import StopDetail from "../app/(app)/stop/[id]";

describe("stop confirm", () => {
  it("confirms the stop from the button", async () => {
    const view = await render(<StopDetail />);
    fireEvent.press(view.getByTestId("stop-confirm"));
    expect(mockCompleteStop).toHaveBeenCalledWith("stop-priya");
  });
});
