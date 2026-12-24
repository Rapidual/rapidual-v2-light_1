import { readdirSync, readFileSync, statSync, existsSync } from "fs";
import { join, relative } from "path";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";

const mockRepo = {
  fetchActivity: jest.fn(), fetchPoints: jest.fn(), fetchInbox: jest.fn(), fetchImpact: jest.fn(),
  fetchPickupHistory: jest.fn(), cancelOrder: jest.fn(), submitClaim: jest.fn(),
};
jest.mock("@/data/repo", () => {
  const actual = jest.requireActual("@/data/repo");
  const names = ["fetchActivity", "fetchPoints", "fetchInbox", "fetchImpact", "fetchPickupHistory", "cancelOrder", "submitClaim"];
  const forward = (name: string) => (...args: unknown[]) => (mockRepo as Record<string, jest.Mock>)[name]!(...args);
  return { ...actual, ...Object.fromEntries(names.map((k) => [k, forward(k)])) };
});
const mockUpload = jest.fn();
jest.mock("@/lib/photos", () => ({
  pickCustodyPhoto: jest.fn(async () => "file:///a.jpg"),
  uploadReportPhoto: (...args: unknown[]) => mockUpload(...args),
}));
const mockRedirect = jest.fn((_props: { href: string }) => null);
jest.mock("expo-router", () => ({
  useFocusEffect: jest.fn(),
  Redirect: (props: { href: string }) => mockRedirect(props),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ id: "a1111111-1111-4111-8111-111111111111" }),
}));

import { useActivity } from "@/store/activity";
import { useLoyalty } from "@/store/loyalty";
import { useNotifications } from "@/store/notifications";
import { useBooking } from "@/store/booking";
import { resetAll } from "@/lib/hydrate";
import { cartSubtotalCents } from "@/store/retailCatalog";
import { FEATURES } from "@/lib/features";
import type { ActivityItem } from "@/data/activityTypes";
import Activity from "../app/(tabs)/activity";
import Notifications from "../app/notifications";
import Rewards from "../app/rewards";
import Refer from "../app/refer";
import Recurring from "../app/recurring";
import Report from "../app/report/[id]";

const ROOT = join(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const order = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: "o1", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "2 bags", date: "Fri", amount: 13,
  status: "upcoming", icon: "shirt", bags: 2, stage: "scheduled", ...over,
});

beforeEach(() => {
  for (const fn of Object.values(mockRepo)) fn.mockReset().mockResolvedValue(null);
  mockUpload.mockReset();
  resetAll();
});

describe("no sample data in the app source", () => {
  const files = [...sources(join(ROOT, "app")), ...sources(join(ROOT, "src"))];

  it("has no mock folder and nothing imports one", () => {
    expect(existsSync(join(ROOT, "src/mock"))).toBe(false);
    const hits = files.filter((f) => /from "(@\/|\.\.?\/)*mock|require\("[^"]*mock/.test(readFileSync(f, "utf8")));
    expect(hits.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it.each([
    ["sample names and ids", /MOCK_|PICKUP_HISTORY|ord_demo|REFERRAL\b|cannedReply|RAPID-J4K9|\bMaya\b/],
    ["unmeasured claims", /94\s?%|Arrives today|neighbors already|within 24 hours|swings by/i],
    ["pretend success", /simulated/i],
    ["promo codes", /WELCOME15|RAPID15|FREEDEL|LAUNDRY_PROMOS/],
  ])("has no %s", (_name, pattern) => {
    const hits = files.flatMap((f) =>
      readFileSync(f, "utf8").split("\n").flatMap((line, i) => (pattern.test(line) ? [`${relative(ROOT, f)}:${i + 1}`] : [])));
    expect(hits).toEqual([]);
  });
});

describe("stores start empty and stay honest", () => {
  it("shows nothing before a read, and keeps a failed read apart from an empty one", async () => {
    expect(useActivity.getState()).toMatchObject({ items: [], status: "loading", live: false });
    expect(useNotifications.getState()).toMatchObject({ items: [], status: "loading" });
    expect(useLoyalty.getState().points).toBeNull();
    await useActivity.getState().hydrate();
    expect(useActivity.getState()).toMatchObject({ status: "error", live: false });
    mockRepo.fetchActivity.mockResolvedValue([]);
    await useActivity.getState().hydrate();
    expect(useActivity.getState()).toMatchObject({ items: [], status: "ready", live: true });
  });

  it("keeps the last real orders when a refresh fails", async () => {
    mockRepo.fetchActivity.mockResolvedValueOnce([order()]);
    await useActivity.getState().hydrate();
    mockRepo.fetchActivity.mockRejectedValueOnce(new Error("offline"));
    await useActivity.getState().hydrate();
    expect(useActivity.getState()).toMatchObject({ status: "ready", items: [{ id: "o1" }] });
  });

  it("clears one customer's data on sign-out, and drops a read already in flight", async () => {
    let finish: (rows: ActivityItem[]) => void = () => {};
    mockRepo.fetchActivity.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const pending = useActivity.getState().hydrate();
    useLoyalty.setState({ points: 40, status: "ready" });
    useBooking.setState({ addressId: "someone-else", bagCount: 4 });
    resetAll();
    finish([order()]);
    await pending;
    expect(useActivity.getState().items).toEqual([]);
    expect(useLoyalty.getState().points).toBeNull();
    expect(useBooking.getState()).toMatchObject({ addressId: null, bagCount: null, card: null });
  });

  it("prices a cart from the server's products only", () => {
    const byId = { tg1: { id: "tg1", retailerId: "target", name: "Soap", unitPriceCents: 549 } };
    expect(cartSubtotalCents({ tg1: 3, gone: 2 }, byId)).toBe(1647);
  });

});

describe("screens", () => {
  it("Activity shows loading, then an error with a retry, then the empty state", async () => {
    const view = await render(<Activity />);
    expect(view.getByTestId("activity-loading")).toBeOnTheScreen();
    expect(view.queryByText("Nothing on the way")).toBeNull();
    await act(async () => useActivity.getState().hydrate());
    expect(view.getByTestId("activity-error")).toBeOnTheScreen();
    mockRepo.fetchActivity.mockResolvedValue([]);
    await fireEvent.press(view.getByTestId("activity-retry"));
    await waitFor(() => expect(view.getByText("Nothing on the way")).toBeOnTheScreen());
  });

  it("cancels only after a clear yes, and keeps the pickup when the server refuses", async () => {
    useActivity.setState({ items: [order()], status: "ready", live: true });
    mockRepo.cancelOrder.mockResolvedValue(false);
    const view = await render(<Activity />);
    await fireEvent.press(view.getByText("Upcoming"));
    expect(view.queryByText("Reschedule")).toBeNull();
    await fireEvent.press(view.getByText("Cancel"));
    expect(mockRepo.cancelOrder).not.toHaveBeenCalled();
    expect(view.getByText("Cancel this pickup?")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("cancel-no"));
    expect(mockRepo.cancelOrder).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText("Cancel"));
    await fireEvent.press(view.getByTestId("cancel-yes"));
    await waitFor(() => expect(view.getByText(/It's still booked/)).toBeOnTheScreen());
    expect(useActivity.getState().items).toHaveLength(1);
    mockRepo.cancelOrder.mockResolvedValue(true);
    await fireEvent.press(view.getByTestId("cancel-yes"));
    await waitFor(() => expect(useActivity.getState().items).toHaveLength(0));
  });

  it("Notifications and Rewards say when they could not load", async () => {
    const inbox = await render(<Notifications />);
    await waitFor(() => expect(inbox.getByTestId("notifications-error")).toBeOnTheScreen());
    const rewards = await render(<Rewards />);
    await waitFor(() => expect(rewards.getByTestId("rewards-error")).toBeOnTheScreen());
    mockRepo.fetchPoints.mockResolvedValue(0);
    await fireEvent.press(rewards.getByTestId("rewards-retry"));
    await waitFor(() => expect(rewards.getByTestId("rewards-balance")).toBeOnTheScreen());
    expect(rewards.queryByText(/Redeem$|Gold|Platinum/)).toBeNull();
  });

  it("Referrals and the usual pickup day promise nothing the server does not do", async () => {
    const refer = await render(<Refer />);
    expect(refer.toJSON()).toBeNull();
    expect(mockRedirect).toHaveBeenCalledWith({ href: "/(tabs)" });
    FEATURES.referrals = true;
    const open = await render(<Refer />);
    FEATURES.referrals = false;
    expect(open.getByTestId("refer-empty")).toBeOnTheScreen();
    expect(open.queryByText(/\$/)).toBeNull();
    const day = await render(<Recurring />);
    expect(day.getByText("We don't book this for you yet. You still book each pickup.")).toBeOnTheScreen();
    expect(day.queryByText("Next pickup")).toBeNull();
  });

  it("a problem report says it was sent only when it was", async () => {
    mockRepo.submitClaim.mockResolvedValue(false);
    const view = await render(<Report />);
    await fireEvent.press(view.getByText("Damaged item"));
    await fireEvent.press(view.getByTestId("report-submit"));
    await waitFor(() => expect(view.getByTestId("report-error")).toBeOnTheScreen());
    expect(view.queryByText("Report sent")).toBeNull();

    await fireEvent.press(view.getByText("Add a photo"));
    mockUpload.mockResolvedValue(null);
    mockRepo.submitClaim.mockClear();
    await fireEvent.press(view.getByTestId("report-submit"));
    await waitFor(() => expect(view.getByText(/photo didn't upload/)).toBeOnTheScreen());
    expect(mockRepo.submitClaim).not.toHaveBeenCalled();

    mockUpload.mockResolvedValue("u/o/report-1.jpg");
    mockRepo.submitClaim.mockResolvedValue(true);
    await fireEvent.press(view.getByTestId("report-submit"));
    await waitFor(() => expect(view.getByText("Report sent")).toBeOnTheScreen());
    expect(mockRepo.submitClaim).toHaveBeenCalledWith("a1111111-1111-4111-8111-111111111111", "damage", "", "u/o/report-1.jpg", undefined);
  });
});
