import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import { PRIVACY_URL, SUPPORT_URL, TERMS_URL } from "@rapidual/shared";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));

import appConfig from "../app.config";
import Legal from "../app/legal";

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

it("opens the Privacy Policy, the Terms, and the help page from Legal", async () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  const view = await render(<Legal />);
  await fireEvent.press(view.getByTestId("legal-privacy"));
  await fireEvent.press(view.getByTestId("legal-terms"));
  await fireEvent.press(view.getByTestId("legal-support"));
  expect(openURL.mock.calls).toEqual([[PRIVACY_URL], [TERMS_URL], [SUPPORT_URL]]);
  expect(PRIVACY_URL).toBe("https://rapidual.com/privacy");
  expect(TERMS_URL).toBe("https://rapidual.com/terms");
  expect(SUPPORT_URL).toBe("https://rapidual.com/support");
  expect(view.queryByTestId("legal-failed")).toBeNull();
  expect(view.getByTestId("delete-account-legal-row")).toBeOnTheScreen();
});

it("shows the address when the page can't open", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no browser"));
  const view = await render(<Legal />);
  await fireEvent.press(view.getByTestId("legal-privacy"));
  await waitFor(() => expect(view.getByText("Couldn't open the page. Go to rapidual.com/privacy in your browser.")).toBeOnTheScreen());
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
