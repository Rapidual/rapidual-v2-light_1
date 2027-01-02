import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";

jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
const mockRead = jest.fn(); const mockSave = jest.fn();
jest.mock("@/lib/routeDays", () => ({ ...jest.requireActual("@/lib/routeDays"), fetchRouteDays: () => mockRead(), saveRouteDays: (...a: unknown[]) => mockSave(...a) }));
import PickupDays from "../app/(admin)/pickup-days";
import { readRouteDays } from "@/lib/routeDays";

const newport = readRouteDays({ route_id: "np", name: "OC · Newport Coast", zips: ["92660", "92625"], weekdays: [5], booked: { "5": 2 } });
const show = () => render(<ThemeProvider scheme="dark"><PickupDays /></ThemeProvider>);
beforeEach(() => jest.clearAllMocks());

it("adds a day, and only offers Save when something changed", async () => {
  mockRead.mockResolvedValue([newport]);
  mockSave.mockResolvedValueOnce({ problem: "You're offline. That wasn't saved." }).mockResolvedValueOnce({ left: 0 });
  const view = await show();
  expect(await view.findByText("Newport Coast")).toBeOnTheScreen();
  expect(view.queryByTestId("save-np")).toBeNull();
  expect(view.getByLabelText("Saturday")).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("day-np-2"));
  await fireEvent.press(view.getByTestId("save-np"));
  expect(await view.findByText("You're offline. That wasn't saved.")).toBeOnTheScreen();
  mockRead.mockResolvedValue([{ ...newport, weekdays: [2, 5] }]);
  await fireEvent.press(view.getByTestId("save-np"));
  await waitFor(() => expect(mockSave).toHaveBeenLastCalledWith("np", [2, 5]));
  await waitFor(() => expect(view.queryByTestId("save-np")).toBeNull());
});

it("warns about pickups on a day being removed, and never leaves a route with none", async () => {
  mockRead.mockResolvedValue([newport]);
  mockSave.mockResolvedValue({ left: 2 });
  const view = await show();
  await fireEvent.press(await view.findByTestId("day-np-5"));
  expect(view.getByText("2 pickups already booked on Friday. They stay booked.")).toBeOnTheScreen();
  expect(view.getByTestId("save-np")).toBeDisabled();
  await fireEvent.press(view.getByTestId("day-np-3"));
  await fireEvent.press(view.getByTestId("save-np"));
  expect(await view.findByTestId("days-left")).toBeOnTheScreen();
});

it("says when it didn't load", async () => {
  mockRead.mockResolvedValue(null);
  expect(await (await show()).findByText("Couldn't load pickup days")).toBeOnTheScreen();
});
