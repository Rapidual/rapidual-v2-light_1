import { fireEvent, render, waitFor } from "@testing-library/react-native";
import type { ManifestStop } from "@rapidual/shared";

const mockPhone = { photo: "file:///bag.jpg" as string | null, blocked: false };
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
  world: { stops: [{ id: stop.id, orderId: stop.orderId, kind: "laundry_pickup" }], bags: [] as unknown[] },
  scanStop: jest.fn(async () => null),
  startStop: jest.fn(async () => null),
  completeStop: mockCompleteStop,
  markException: jest.fn(async () => null),
  savePhoto: jest.fn(async (): Promise<string | null> => null),
  userId: "d1",
  sendPending: jest.fn(async () => undefined),
};

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ id: "stop-priya" }),
}));

jest.mock("@/staff/store/manifest", () => ({
  useOps: Object.assign((select: (state: typeof mockOps) => unknown) => select(mockOps), { getState: () => mockOps }),
}));

jest.mock("@/staff/lib/photos", () => ({
  ...jest.requireActual("@/staff/lib/photos"),
  capturePhoto: async () => mockPhone.photo,
  cameraBlocked: async () => mockPhone.blocked,
}));

import StopDetail, { stopCodes } from "../../app/(drive)/stop/[id]";

const BAG = { id: "b1", orderId: stop.orderId!, tagId: "RPL-11111111-B1", seq: 1, custody: "tagged" as const };
const swipe = (node: Parameters<typeof fireEvent>[0]) => fireEvent(node, "accessibilityAction", { nativeEvent: { actionName: "activate" } });
const reset = () => {
  Object.assign(stop, { stopStatus: "pending", scannedTags: [] });
  mockOps.world.bags = [];
  Object.assign(mockPhone, { photo: "file:///bag.jpg", blocked: false });
  jest.clearAllMocks();
};

describe("one step at a time", () => {
  beforeEach(reset);

  it("starts the stop first, with nothing to confirm yet", async () => {
    const view = await render(<StopDetail />);
    expect(view.queryByTestId("stop-confirm")).toBeNull();
    await fireEvent.press(view.getByTestId("stop-here"));
    expect(mockOps.startStop).toHaveBeenCalledWith("stop-priya");
  });

  it("asks for every bag before it can be confirmed", async () => {
    stop.stopStatus = "enroute";
    mockOps.world.bags = [BAG];
    const view = await render(<StopDetail />);
    expect(view.getByTestId("stop-scan")).toBeOnTheScreen();
    expect(view.queryByTestId("stop-confirm")).toBeNull();
    await fireEvent.changeText(view.getByTestId("bag-tag-input"), "rpl-11111111-b1");
    await fireEvent.press(view.getByTestId("bag-tag-submit"));
    expect(mockOps.scanStop).toHaveBeenCalledWith("stop-priya", "RPL-11111111-B1");
  });

  it("confirms with a swipe once every bag is scanned", async () => {
    stop.stopStatus = "enroute";
    mockOps.world.bags = [BAG];
    stop.scannedTags = [BAG.tagId];
    const view = await render(<StopDetail />);
    // A tap is not a swipe.
    await fireEvent.press(view.getByTestId("stop-confirm"));
    expect(mockCompleteStop).not.toHaveBeenCalled();
    await swipe(view.getByTestId("stop-confirm"));
    expect(mockCompleteStop).toHaveBeenCalledWith("stop-priya");
  });

  it("reports a problem only after one is picked, and swiped", async () => {
    stop.stopStatus = "enroute";
    const view = await render(<StopDetail />);
    await fireEvent.press(view.getByTestId("stop-problem"));
    await swipe(view.getByTestId("stop-problem-confirm"));
    expect(mockOps.markException).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("problem-no_show"));
    await swipe(view.getByTestId("stop-problem-confirm"));
    expect(mockOps.markException).toHaveBeenCalledWith("stop-priya", "no_show");
    expect(mockCompleteStop).not.toHaveBeenCalled();
  });

  it("names the hamper, and doesn't call a second look at it a mistake", async () => {
    stop.stopStatus = "enroute"; stop.scannedTags = [BAG.tagId];
    mockOps.world.bags = [{ ...BAG, custody: "picked_up", hamper: "RPD4K7Q9M" }, { ...BAG, id: "b2", tagId: "RPL-11111111-B2", seq: 2 }];
    const view = await render(<StopDetail />);
    expect(view.getByText("RPD 4K7Q 9M")).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("bag-tag-input"), "rpd 4k7q-9m");
    await fireEvent.press(view.getByTestId("bag-tag-submit"));
    expect(view.getByTestId("ops-message")).toHaveTextContent("RPD 4K7Q 9M is already scanned");
    expect(mockOps.scanStop).not.toHaveBeenCalled();
  });

  it("gives a way out when they left fewer bags than they booked", async () => {
    stop.stopStatus = "enroute";
    mockOps.world.bags = [BAG, { ...BAG, id: "b2", tagId: "RPL-11111111-B2", seq: 2 }];
    const none = await render(<StopDetail />);
    expect(none.queryByTestId("stop-short")).toBeNull();
    await none.unmount();
    stop.scannedTags = [BAG.tagId];
    const view = await render(<StopDetail />);
    await fireEvent.press(view.getByText("Only 1 bag here, not 2?"));
    expect(view.getByTestId("stop-short-why")).toHaveTextContent("Take the 1 bag. WashHQ counts them, and the customer pays for what's there.");
    await swipe(view.getByTestId("stop-problem-confirm"));
    expect(mockOps.markException).toHaveBeenCalledWith("stop-priya", "wrong_bag_count", "Scanned 1 of 2");
  });

  it("says why no camera opened, and stays quiet when they just changed their mind", async () => {
    stop.stopStatus = "enroute";
    mockPhone.photo = null;
    const view = await render(<StopDetail />);
    await fireEvent.press(view.getByTestId("stop-photo"));
    expect(view.queryByTestId("ops-message")).toBeNull();
    mockPhone.blocked = true;
    await fireEvent.press(view.getByTestId("stop-photo"));
    await waitFor(() => expect(view.getByTestId("ops-message")).toHaveTextContent(/Turn one on in Settings/));
  });

  it("does not call a photo saved when the upload failed", async () => {
    stop.stopStatus = "enroute";
    mockOps.savePhoto.mockResolvedValueOnce("The photo is gone from this phone. Take another one.");
    const view = await render(<StopDetail />);
    await fireEvent.press(view.getByTestId("stop-photo"));
    await waitFor(() => expect(view.getByText("The photo is gone from this phone. Take another one.")).toBeOnTheScreen());
    expect(view.queryByTestId("photo-saved")).toBeNull();
    expect(mockOps.savePhoto).toHaveBeenCalledWith("stop-priya", "file:///bag.jpg");
  });
});

it("shows a driver the bag code at the store, and says what a miss means there", async () => {
  reset();
  Object.assign(stop, { kind: "retail_store_pickup", customerName: "Paper & Bow", orderId: undefined, stopStatus: "enroute", notes: "The bag says F91EC9" });
  mockOps.world.stops = [{ id: stop.id, orderId: null, kind: "retail_store_pickup"}] as unknown as typeof mockOps.world.stops;
  const view = await render(<StopDetail />);
  expect(view.getByTestId("stop-code")).toHaveTextContent("Look for this on the bagF91EC9");
  expect(view.queryByTestId("stop-note")).toBeNull();
  expect(view.getByText("Pick up 1 store bag")).toBeOnTheScreen();
  await fireEvent.press(view.getByText("Problem?"));
  expect(await view.findByText("The store is closed or doesn't have it")).toBeOnTheScreen();
});

it("puts the customer's words apart from the bag code, and leaves anything else alone", () => {
  expect(stopCodes("The bag says F91EC9\nGate 4411. Leave it by the blue pot.", "retail_dropoff")).toEqual({ codes: [{ label: "Check the bag says", value: "F91EC9" }], rest: "Gate 4411. Leave it by the blue pot." });
  expect(stopCodes("2 bags. Each says F91EC9", "retail_dropoff")).toEqual({ codes: [], rest: "2 bags. Each says F91EC9" });
  expect(stopCodes("Pickup number 1187-42\nName: Rapidual\nGo to Order Pickup", "retail_store_pickup")).toEqual({ codes: [{ label: "Pickup number", value: "1187-42" }, { label: "Name on the order", value: "Rapidual" }], rest: "Go to Order Pickup" });
  expect(stopCodes("Pickup number 1187-42\nName: Rapidual\nGo to Order Pickup\n1 × Red towel\n2 × Desk lamp", "retail_store_pickup")).toEqual({ codes: [{ label: "Pickup number", value: "1187-42" }, { label: "Name on the order", value: "Rapidual" }], rest: "Go to Order Pickup\n1 × Red towel\n2 × Desk lamp" });
  expect(stopCodes("From Target\nLeave with the doorman or front desk\nGate code 4411", "retail_dropoff")).toEqual({ codes: [{ label: "Gate code", value: "4411" }], rest: "From Target\nLeave with the doorman or front desk" });
});

it("asks for a photo at the door on a drop-off, shows it, and never makes it a condition", async () => {
  reset();
  Object.assign(stop, { kind: "retail_dropoff", customerName: "Sam", orderId: undefined, stopStatus: "enroute", notes: "The bag says F91EC9\nBlue door" });
  const view = await render(<StopDetail />);
  expect(view.getByTestId("stop-note")).toHaveTextContent("Blue door");
  expect(view.getByTestId("stop-confirm")).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("stop-proof"));
  expect(mockOps.savePhoto).toHaveBeenCalledWith("stop-priya", "file:///bag.jpg");
  expect(await view.findByTestId("photo-saved")).toBeOnTheScreen();
  expect(view.getByTestId("stop-retake")).toBeOnTheScreen();
  await swipe(view.getByTestId("stop-confirm"));
  expect(mockCompleteStop).toHaveBeenCalledTimes(1);
});
