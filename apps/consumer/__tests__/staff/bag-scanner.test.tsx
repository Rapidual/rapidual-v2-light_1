import { act, fireEvent, render } from "@testing-library/react-native";

type Scan = (e: { data: string }) => void;
const mockCamera = { scan: null as Scan | null, types: [] as string[], other: null as Scan | null, available: true, fails: false, closed: 0 };
jest.mock("expo-camera", () => ({
  CameraView: Object.defineProperty(Object.assign((p: { onBarcodeScanned: Scan; barcodeScannerSettings: { barcodeTypes: string[] } }) => { mockCamera.scan = p.onBarcodeScanned; mockCamera.types = p.barcodeScannerSettings.barcodeTypes; return null; }, {
    onModernBarcodeScanned: (f: Scan) => { mockCamera.other = f; return { remove: () => { mockCamera.other = null; } }; },
    launchScanner: async () => { if (mockCamera.fails) throw new Error("unavailable"); },
    dismissScanner: async () => { mockCamera.closed += 1; },
  }), "isModernBarcodeScannerAvailable", { get: () => mockCamera.available }),
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));

import { BagScanner, SLOW_MS } from "@/staff/components/BagScanner";

const onScan = jest.fn();
beforeEach(() => { jest.useFakeTimers(); onScan.mockClear(); Object.assign(mockCamera, { other: null, available: true, fails: false, closed: 0 }); });
afterEach(() => jest.useRealTimers());
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

it("reads the square, and only squares", async () => {
  await render(<BagScanner onScan={onScan} />);
  await act(async () => mockCamera.scan!({ data: "RPD 4K7Q 9M" }));
  expect(onScan).toHaveBeenCalledWith("RPD 4K7Q 9M");
  expect(mockCamera.types).toEqual(["qr"]);
});

it("offers help once nothing has been read for a while, and stops when something is", async () => {
  const view = await render(<BagScanner onScan={onScan} />);
  await wait(SLOW_MS - 1);
  expect(view.queryByTestId("bag-slow")).toBeNull();
  await wait(1);
  expect(view.getByTestId("bag-slow")).toBeOnTheScreen();
  await act(async () => mockCamera.scan!({ data: "RPD 4K7Q 9M" }));
  expect(view.queryByTestId("bag-slow")).toBeNull();
});

it("the phone's own scanner reads one, closes, and gives the camera back", async () => {
  const view = await render(<BagScanner onScan={onScan} />);
  await wait(SLOW_MS);
  await fireEvent.press(view.getByTestId("bag-other"));
  expect(view.queryByTestId("bag-camera-light")).toBeNull();
  expect(view.getByTestId("bag-tag-input")).toBeOnTheScreen();
  await act(async () => mockCamera.other!({ data: "RPD 2BBB 22" }));
  expect(onScan).toHaveBeenCalledWith("RPD 2BBB 22");
  expect(mockCamera.closed).toBe(1);
  expect(view.getByTestId("bag-camera-light")).toBeOnTheScreen();
});

it("closed without a scan, or never opened, nobody is stuck", async () => {
  const view = await render(<BagScanner onScan={onScan} />);
  await wait(SLOW_MS);
  await fireEvent.press(view.getByTestId("bag-other"));
  await fireEvent.press(view.getByTestId("bag-camera-back"));
  expect(view.getByTestId("bag-camera-light")).toBeOnTheScreen();
  mockCamera.fails = true;
  await wait(SLOW_MS);
  await fireEvent.press(view.getByTestId("bag-other"));
  expect(view.getByTestId("bag-camera-light")).toBeOnTheScreen();
});

it("isn't offered on a phone that doesn't have one, and the letters always work", async () => {
  mockCamera.available = false;
  const view = await render(<BagScanner onScan={onScan} />);
  await wait(SLOW_MS);
  expect(view.queryByTestId("bag-other")).toBeNull();
  await fireEvent.press(view.getByText("Code won't scan? Type it"));
  await fireEvent.changeText(view.getByLabelText("Code under the square"), "rpd 4k7q-9m");
  await fireEvent.press(view.getByTestId("bag-tag-submit"));
  expect(onScan).toHaveBeenCalledWith("RPD4K7Q9M");
});
