import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { PushAsk } from "@/components/PushAsk";

const mockStatus = jest.fn();
const mockEnable = jest.fn();
jest.mock("@/lib/push", () => ({ readPushStatus: () => mockStatus(), enablePushFromUser: () => mockEnable() }));

const state = (permission: string) => ({ kind: "permission", permission, registered: false, error: null });
beforeEach(() => { mockStatus.mockReset(); mockEnable.mockReset(); });

it("asks someone who hasn't been asked, goes straight to the phone's question, and leaves", async () => {
  mockStatus.mockResolvedValue(state("undetermined"));
  mockEnable.mockResolvedValue({ ok: true });
  await render(<PushAsk title="Want to know when your driver is on the way?" />);
  await fireEvent.press(await screen.findByTestId("push-ask-on"));
  expect(mockEnable).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByTestId("push-ask")).toBeNull());
});

it.each([state("granted"), state("denied"), { kind: "unavailable" }])("stays away for %j", async (s) => {
  mockStatus.mockResolvedValue(s);
  await render(<PushAsk title="Want to know?" />);
  await waitFor(() => expect(mockStatus).toHaveBeenCalled());
  expect(screen.queryByTestId("push-ask")).toBeNull();
});
