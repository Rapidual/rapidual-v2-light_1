import { fireEvent, render } from "@testing-library/react-native";
import { Text } from "react-native";
import { CrashBoundary } from "@/components/CrashScreen";

const mockInit = jest.fn();
const mockCapture = jest.fn();
jest.mock("@sentry/react-native", () => ({ init: (o: unknown) => mockInit(o), captureException: (e: unknown) => mockCapture(e) }));
jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn().mockResolvedValue(undefined) }));

let broken = true;
const Screen = () => { if (broken) throw new Error("Nora at 210 Marine Ave broke it"); return <Text>back</Text>; };

describe("a crash while drawing", () => {
  beforeEach(() => { broken = true; jest.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => jest.restoreAllMocks());

  it("shows a way forward instead of a blank screen, and never the error", async () => {
    const onError = jest.fn();
    const view = await render(<CrashBoundary onError={onError}><Screen /></CrashBoundary>);
    expect(view.getByText("Something went wrong")).toBeTruthy();
    expect(view.queryByText(/Marine/)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    broken = false;
    await fireEvent.press(view.getByTestId("crash-retry"));
    expect(view.getByText("back")).toBeTruthy();
  });
});

describe("crash reporting", () => {
  const load = (dsn?: string) => {
    if (dsn) process.env.EXPO_PUBLIC_SENTRY_DSN = dsn; else delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    let mod!: typeof import("@/lib/monitoring");
    jest.isolateModules(() => { mod = require("@/lib/monitoring"); });
    return mod;
  };
  beforeEach(() => { mockInit.mockClear(); mockCapture.mockClear(); });

  it("does nothing at all without a key", () => {
    const m = load();
    m.initMonitoring();
    m.reportClientError(new Error("x"));
    expect(mockInit).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("with a key, records no screens and strips who, where, and how they pay", () => {
    const m = load("https://key@example.ingest.sentry.io/1");
    m.initMonitoring();
    const o = mockInit.mock.calls[0]![0] as { sendDefaultPii: boolean; replaysSessionSampleRate: number; tracesSampleRate: number; beforeSend: (e: unknown) => unknown; beforeBreadcrumb: (c: unknown) => unknown };
    expect(o).toMatchObject({ sendDefaultPii: false, replaysSessionSampleRate: 0, tracesSampleRate: 0, attachScreenshot: false, attachViewHierarchy: false, enableNetworkBreadcrumbs: false, enableAutoBreadcrumbTracking: false });
    expect(o.beforeBreadcrumb({ category: "console", message: "Nora" })).toBeNull();
    const sent = JSON.stringify(o.beforeSend({
      message: "nora@example.com at 210 Marine Ave, (714) 555-0100, 33.6189, -117.9298, pi_3Nabcdefgh123", extra: { phone: "7145550100", lat: 33.6, step: "count" },
    }));
    for (const secret of ["nora", "Marine", "555", "33.6", "pi_3"]) expect(sent).not.toContain(secret);
    expect(sent).toContain("count");
    m.reportClientError(new Error("x"));
    expect(mockCapture).toHaveBeenCalledTimes(1);
  });
});
