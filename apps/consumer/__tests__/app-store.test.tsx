import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }), useFocusEffect: jest.fn() }));
jest.mock("@/components/ModeSwitch", () => ({ ModeSwitch: () => null }));
jest.mock("@/feedback/FeedbackHost", () => ({ openFeedback: jest.fn(), useFeedbackOn: () => false }));
jest.mock("@/store/roles", () => ({ useRoles: () => jest.fn() }));
jest.mock("@/store/session", () => ({ useSession: () => null }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));

import appConfig from "../app.config";
import { LegalNote } from "@/components/LegalNote";
import { AccountScreen } from "@/components/account/AccountScreen";

const REPO = join(__dirname, "../../..");
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (name === "node_modules" || name === "__tests__") return [];
  return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const files = ["apps/consumer/app", "apps/consumer/src", "packages"].flatMap((d) => sources(join(REPO, d)));

it("is an iPhone app", () => {
  expect(appConfig({ config: {} } as Parameters<typeof appConfig>[0]).ios?.supportsTablet).toBe(false);
});

it("asks for a driver's permissions in words a customer can understand", () => {
  const ios = appConfig({ config: {} } as Parameters<typeof appConfig>[0]).ios?.infoPlist as Record<string, string>;
  expect(ios.NSLocationWhenInUseUsageDescription).toMatch(/online as a Rapidual driver.*Sharing stops when you go offline\. Ordering never asks for it/);
  expect(ios.NSLocationAlwaysAndWhenInUseUsageDescription).toBe(ios.NSLocationWhenInUseUsageDescription);
  expect(ios.NSCameraUsageDescription).toMatch(/photos of your bags/);
  // Nobody is asked for "Always", and the only code that asks for location at all is Drive's.
  const asks = (what: RegExp) => files.filter((f) => what.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f));
  expect(asks(/requestBackgroundPermissionsAsync/)).toEqual([]);
  expect(asks(/requestForegroundPermissionsAsync/)).toEqual(["apps/consumer/src/staff/lib/location.ts"]);
  // Notifications are asked for by a button, never at launch.
  expect(asks(/syncPushRegistration\("sign_in"\)/)).toEqual(["apps/consumer/src/lib/push.ts"]);
  expect(asks(/enablePushFromUser\(\)/).filter((f) => !f.endsWith("lib/push.ts"))).toEqual(["apps/consumer/app/notifications.tsx", "apps/consumer/src/components/PushAsk.tsx"]);
});

it.each([["Account", <AccountScreen key="a" mode="customer" />, "account-%-page"], ["sign-up", <LegalNote key="s" />, "legal-%"]])("opens the Privacy Policy, the Terms, and the help page from %s", async (_where, screen, id) => {
  const openURL = jest.spyOn(Linking, "openURL").mockReset().mockResolvedValue(true);
  const view = await render(screen);
  for (const page of ["privacy", "terms", "support"]) await fireEvent.press(view.getByTestId(id.replace("%", page)));
  expect(openURL.mock.calls).toEqual([["https://rapidual.com/privacy"], ["https://rapidual.com/terms"], ["https://rapidual.com/support"]]);
});

it("shows the address when the page can't open", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no browser"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const view = await render(<AccountScreen mode="customer" />);
  await fireEvent.press(view.getByTestId("account-privacy-page"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith("That page didn't open", "Go to rapidual.com/privacy in your browser."));
});

it("keeps the legal addresses in one place", () => {
  const hits = files.filter((f) => /rapidual\.com\/(privacy|terms|support)/.test(readFileSync(f, "utf8")));
  expect(hits.map((f) => relative(REPO, f))).toEqual(["packages/shared/src/legal.ts"]);
});

it("never says 24/7. Scheduled pickups run Monday to Friday, 8 AM to 6 PM", () => {
  const hits = files.filter((f) => /24\s?\/\s?7|24 hours a day|around the clock|any time of day/i.test(readFileSync(f, "utf8")));
  expect(hits.map((f) => relative(REPO, f))).toEqual([]);
});

it("has no chat screen, and nothing points at one", () => {
  const hits = files.filter((f) => f.includes("/apps/") && /["'`(]\/?(\(tabs\)\/)?chat["'`/]|cannedReply|chat_messages/.test(readFileSync(f, "utf8")));
  expect(hits.map((f) => relative(REPO, f))).toEqual([]);
});

it("offers a friend credit only from the server, and only when it's open", () => {
  const source = (p: string) => readFileSync(join(REPO, "apps/consumer", p), "utf8");
  expect(files.filter((f) => /push\("\/refer"\)|href: "\/refer"/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f))).toEqual(["apps/consumer/app/(tabs)/profile.tsx"]);
  expect(source("app/(tabs)/profile.tsx")).toContain("friends ? [REFER] : []");
  // No amount is written into the app. Thomas sets it in the database.
  expect(source("app/refer.tsx")).not.toMatch(/\$[0-9]/);
});
