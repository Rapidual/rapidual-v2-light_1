const mockCapture = jest.fn();
jest.mock("react-native-view-shot", () => ({ captureScreen: () => mockCapture() }));
import { snapScreen } from "@/feedback/snap";

it("gives the picture an address it can be sent from", async () => {
  mockCapture.mockResolvedValueOnce("/private/var/tmp/a.jpg").mockResolvedValueOnce("file:///data/b.jpg").mockRejectedValueOnce(new Error("no"));
  expect(await snapScreen()).toBe("file:///private/var/tmp/a.jpg");
  expect(await snapScreen()).toBe("file:///data/b.jpg");
  expect(await snapScreen()).toBeNull();
});
