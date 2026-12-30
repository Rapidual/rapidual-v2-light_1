import { ThemeProvider } from "@rapidual/ui";
import { fireEvent, render } from "@testing-library/react-native";

jest.mock("@/lib/supabase", () => ({ supabase: { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }), auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
jest.mock("expo-router", () => ({ useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]), useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

import Activity from "../app/(tabs)/activity";
import { useActivity } from "@/store/activity";

describe("the Orders tab", () => {
  const items = [
    { id: "c1", title: "Wash · Dry · Fold", subtitle: "2 bags · Canceled", date: "Thu, Dec 10", amount: 0, status: "canceled", icon: "shirt" },
    { id: "p1", title: "Wash · Dry · Fold", subtitle: "1 bag · Booked", date: "Thu, Dec 10", amount: 6.96, status: "upcoming", icon: "shirt" },
    { id: "d1", title: "Wash · Dry · Fold", subtitle: "3 bags · Delivered", date: "Mon, Dec 7", amount: 20, status: "completed", icon: "shirt" },
  ];
  const renderActivity = async () => {
    useActivity.setState({ items: items as never, live: true, hydrate: jest.fn() as never });
    return await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
  };
  it("has four tabs, and Canceled lists only what was canceled", async () => {
    const u = await renderActivity();
    const tabs = u.getAllByRole("tab");
    expect(tabs.map((t) => t.props.accessibilityLabel)).toEqual(["Now", "Upcoming", "Done", "Canceled"]);
    // Nothing is on its way, and one is upcoming, so it opens there. An empty first look says the booking is lost.
    expect(tabs[1]?.props.accessibilityState.selected).toBe(true);
    await fireEvent.press(u.getByLabelText("Canceled"));
    expect(u.getByLabelText(/Wash · Dry · Fold, 2 bags · Canceled, Thu, Dec 10/)).toBeTruthy();
    expect(u.queryByText("1 bag · Booked")).toBeNull();
    expect(u.queryByText("$0.00")).toBeNull();
    expect(u.queryByText("Reschedule")).toBeNull();
    expect(u.queryByText("Receipt")).toBeNull();
  });
  it("keeps canceled out of Done, and a booking in Upcoming with its amount", async () => {
    const u = await renderActivity();
    await fireEvent.press(u.getByLabelText("Done"));
    expect(u.queryByText("2 bags · Canceled")).toBeNull();
    expect(u.getByText("3 bags · Delivered")).toBeTruthy();
    await fireEvent.press(u.getByLabelText("Upcoming"));
    expect(u.getByText("1 bag · Booked")).toBeTruthy();
    expect(u.getByText("$6.96")).toBeTruthy();
  });
  it("asks for the orders on every visit, so a new booking is there", async () => {
    const hydrate = jest.fn(async () => undefined);
    useActivity.setState({ items: [] as never, live: true, hydrate: hydrate as never });
    const u = await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
    expect(hydrate).toHaveBeenCalled();
    expect(u.getAllByRole("tab")[0]?.props.accessibilityState.selected).toBe(true);
  });
  it("says so when nothing's canceled", async () => {
    useActivity.setState({ items: [] as never, live: true, hydrate: jest.fn() as never });
    const u = await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
    await fireEvent.press(u.getByLabelText("Canceled"));
    expect(u.getByText("Nothing canceled")).toBeTruthy();
  });
});
