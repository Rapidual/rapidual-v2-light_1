import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import type { DriverApplication } from "@/lib/driverApplication";

const mockReplace = jest.fn();
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn(), canGoBack: () => true }), useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
const mockApi = { mine: jest.fn(), save: jest.fn(async (_f: unknown): Promise<string | null> => null), add: jest.fn(async (): Promise<string | null> => null), submit: jest.fn(async (): Promise<string | null> => null), list: jest.fn(), review: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
  links: jest.fn(async (paths: string[]): Promise<(string | null)[]> => paths.map((x) => `https://signed.example/${x}`)), mode: jest.fn(async () => "live"),
  start: jest.fn(async (_u: string): Promise<unknown> => ({ ok: true, url: null })), refresh: jest.fn(async (_u: string): Promise<unknown> => ({ ok: true, url: null })), link: jest.fn(async (): Promise<unknown> => ({ ok: true, url: "https://apply.checkr.com/x" })),
  renewals: jest.fn(async (_w: string): Promise<unknown> => []), renew: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), decideRenewal: jest.fn(async (..._a: unknown[]): Promise<string | null> => null) };
const mockBrowser = jest.fn(async (_url: string) => ({ type: "dismiss" }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockBrowser(url) }));
jest.mock("@/lib/driverApplication", () => ({
  ...jest.requireActual("@/lib/driverApplication"),
  fetchMyApplication: () => mockApi.mine(), saveApplication: (f: unknown) => mockApi.save(f), addDocument: () => mockApi.add(), submitApplication: () => mockApi.submit(),
  fetchApplications: () => mockApi.list(), reviewApplication: (...a: unknown[]) => mockApi.review(...a), photoLinks: (p: string[]) => mockApi.links(p),
  fetchChecksMode: () => mockApi.mode(), startCheck: (u: string) => mockApi.start(u), refreshCheck: (u: string) => mockApi.refresh(u), checkLink: () => mockApi.link(),
  fetchRenewals: (w: string) => mockApi.renewals(w), sendRenewal: (...a: unknown[]) => mockApi.renew(...a), reviewRenewal: (...a: unknown[]) => mockApi.decideRenewal(...a),
}));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file://photo.jpg" }));

import Approvals from "../app/(admin)/(tabs)/approvals";
import BecomeADriver from "../app/become-a-driver";
import { approvalBlock, checkCopy } from "@/lib/driverCheck";
import { pacificDate, addDays } from "@rapidual/shared";
import { CHECKS, daysUntil, DOCUMENTS, isPhoto, parseDay, phoneDigits, readApplication, readRenewal, showDay, showPhone, typeDay } from "@/lib/driverApplication";

const base: DriverApplication = {
  userId: "u1", status: "draft", legalName: "Ana Applicant", phone: "9495550100", vehicleType: "suv", make: "Honda", model: "CR-V", year: 2021, color: "Blue", plate: "8ABC123",
  licenseExpires: "2099-01-31", insuranceExpires: "2099-01-31", backgroundCheck: "not_started", testCheck: false, note: null, submittedAt: null, documents: {},
};
const allDocs = Object.fromEntries(DOCUMENTS.map((d) => [d.kind, `u1/${d.kind}.jpg`]));
const apply = async (application: Partial<DriverApplication> | null, open = true) => {
  mockApi.mine.mockResolvedValue({ ok: true, open, application: application ? { ...base, ...application } : null });
  return render(<ThemeProvider scheme="light"><BecomeADriver /></ThemeProvider>);
};
beforeEach(() => { jest.clearAllMocks(); });

describe("applying to drive", () => {
  it("is closed until the server opens it, and always has a way back", async () => {
    const view = await apply(null, false);
    expect(await view.findByText("We aren't taking applications yet")).toBeOnTheScreen();
    expect(view.queryByTestId("apply-start")).toBeNull();
  });

  it("checks each answer before saving, and says what to fix", async () => {
    const view = await apply(null);
    await fireEvent.press(await view.findByTestId("apply-start"));
    await fireEvent.press(view.getByTestId("apply-next"));
    expect(view.getByText("Enter a 10-digit phone number")).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("apply-name"), "Ana Applicant");
    await fireEvent.changeText(view.getByTestId("apply-phone"), "+1 (949) 555-0100");
    await fireEvent.changeText(view.getByTestId("apply-license"), "01/31/2020");
    await fireEvent.press(view.getByTestId("apply-next"));
    expect(view.getByText("This has expired. Renew it first.")).toBeOnTheScreen();
    expect(mockApi.save).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId("apply-license"), "01312099");
    await fireEvent.press(view.getByTestId("apply-next"));
    expect(await view.findByText("Your vehicle")).toBeOnTheScreen();
    expect(mockApi.save).toHaveBeenCalledWith({ legalName: "Ana Applicant", phone: "9495550100", licenseExpires: "2099-01-31" });
  });

  it("can't be sent without every photo, and never says it was sent when it wasn't", async () => {
    const view = await apply({});
    await fireEvent.press(await view.findByTestId("apply-next"));
    await fireEvent.press(await view.findByText("Continue"));
    expect(await view.findByText("5 photos to go")).toBeOnTheScreen();
    expect(view.getByTestId("apply-next")).toBeDisabled();
    mockApi.mine.mockResolvedValue({ ok: true, open: true, application: { ...base, documents: allDocs } });
    await fireEvent.press(view.getByTestId("apply-doc-insurance"));
    await waitFor(() => expect(view.getByText("Send application")).toBeOnTheScreen());
    mockApi.submit.mockResolvedValueOnce("You're offline. That wasn't saved.");
    await fireEvent.press(view.getByTestId("apply-next"));
    expect(await view.findByText("You're offline. That wasn't saved.")).toBeOnTheScreen();
    expect(view.queryByTestId("apply-submitted")).toBeNull();
    mockApi.mine.mockResolvedValue({ ok: true, open: true, application: { ...base, status: "submitted", documents: allDocs } });
    await fireEvent.press(view.getByTestId("apply-next"));
    expect(await view.findByText("We have your application")).toBeOnTheScreen();
  });

  it("shows what to fix when it's sent back, and opens Drive once approved", async () => {
    expect(await (await apply({ status: "needs_changes", note: "The insurance photo is blurry" })).findByText("The insurance photo is blurry")).toBeOnTheScreen();
    const view = await apply({ status: "approved" });
    await fireEvent.press(await view.findByTestId("apply-open-drive"));
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
  });
});

describe("the background check", () => {
  it("opens Checkr's own page, and says what to do when there's no link", async () => {
    const view = await apply({ status: "submitted", backgroundCheck: "invited" });
    await fireEvent.press(await view.findByTestId("apply-check-open"));
    await waitFor(() => expect(mockBrowser).toHaveBeenCalledWith("https://apply.checkr.com/x"));
    mockApi.link.mockResolvedValueOnce({ ok: false, message: "Open the email Checkr sent you to continue." });
    await fireEvent.press(view.getByTestId("apply-check-open"));
    expect(await view.findByText("Open the email Checkr sent you to continue.")).toBeOnTheScreen();
  });

  it("tells them where it stands, and never what came back", async () => {
    expect(await (await apply({ status: "submitted" })).findByText("We have your application")).toBeOnTheScreen();
    expect(await (await apply({ status: "submitted", backgroundCheck: "suspended" })).findByText("Checkr needs something from you")).toBeOnTheScreen();
    for (const backgroundCheck of ["pending", "review", "clear", "incomplete"] as const) {
      const view = await apply({ status: "submitted", backgroundCheck });
      expect(await view.findByText("Your background check is under way")).toBeOnTheScreen();
      await view.unmount();
    }
  });
});

describe("keeping documents current", () => {
  it("says how long is left, and sends a new one with a date and photo", async () => {
    const soon = addDays(pacificDate(), 12);
    const view = await apply({ status: "approved", insuranceExpires: soon });
    expect(await view.findByText(/in 12 days. Tap to send the new one/)).toBeOnTheScreen();
    expect(view.getByText("Good until Jan 31, 2099")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("document-insurance"));
    expect(view.getByTestId("renew-send")).toBeDisabled();
    await fireEvent.press(view.getByTestId("renew-photo-0"));
    await fireEvent.changeText(view.getByTestId("renew-date"), "01012020");
    await waitFor(() => expect(view.getByTestId("renew-send")).toBeEnabled());
    await fireEvent.press(view.getByTestId("renew-send"));
    expect(view.getByText("This one has already ended")).toBeOnTheScreen();
    expect(mockApi.renew).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId("renew-date"), "01312099");
    mockApi.renewals.mockResolvedValue([{ userId: "u1", name: "", kind: "insurance", expires: "2099-01-31", photos: [], status: "submitted", note: null, sentAt: "x" }]);
    await fireEvent.press(view.getByTestId("renew-send"));
    await waitFor(() => expect(mockApi.renew).toHaveBeenCalledWith("insurance", "2099-01-31", ["file://photo.jpg"]));
    expect(await view.findByText("You sent a new one. We're checking it.")).toBeOnTheScreen();
    mockApi.renewals.mockResolvedValue([]);
  });

  it("counts days, and only takes a real picture", () => {
    expect([daysUntil("2027-02-04", "2027-01-05"), daysUntil("2027-01-05", "2027-01-05"), daysUntil("2027-01-04", "2027-01-05")]).toEqual([30, 0, -1]);
    const file = (head: number[], size: number) => { const b = new Uint8Array(size); b.set(head); return b.buffer; };
    expect(isPhoto(file([0xff, 0xd8, 0xff, 0xe0], 5000))).toBe(true);
    expect(isPhoto(file([0x89, 0x50, 0x4e, 0x47], 5000))).toBe(true);
    expect([isPhoto(new ArrayBuffer(0)), isPhoto(file([0xff, 0xd8, 0xff], 20)), isPhoto(file([0x3c, 0x68], 5000))]).toEqual([false, false, false]);
  });
});

describe("reviewing an application", () => {
  const review = async (over: Partial<DriverApplication> = {}) => {
    mockApi.list.mockResolvedValue([{ ...base, status: "submitted", submittedAt: "2026-12-23T17:00:00Z", documents: allDocs, ...over }]);
    return render(<ThemeProvider scheme="dark"><Approvals /></ThemeProvider>);
  };

  it("can't be approved by hand. Only a clear check opens Approve, and then it asks once more", async () => {
    const waiting = await review();
    expect(await waiting.findByText("2021 Blue Honda CR-V (SUV)")).toBeOnTheScreen();
    // The year decides whether a license is still good.
    expect(waiting.getAllByText("Jan 31, 2099")).toHaveLength(2);
    expect(waiting.queryByRole("checkbox")).toBeNull();
    expect(waiting.getByTestId("review-approve")).toBeDisabled();
    expect(waiting.getByText("Waiting on the background check")).toBeOnTheScreen();
    await waiting.unmount();

    mockApi.list.mockClear();
    const view = await review({ backgroundCheck: "clear" });
    await fireEvent.press(await view.findByTestId("review-approve"));
    expect(mockApi.review).not.toHaveBeenCalled();
    mockApi.review.mockResolvedValueOnce("Someone else has to review your application");
    await fireEvent.press(view.getByTestId("review-yes"));
    expect(await view.findByText("Someone else has to review your application")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("review-yes"));
    await waitFor(() => expect(mockApi.review).toHaveBeenLastCalledWith("u1", "approved", ""));
    expect(mockApi.list).toHaveBeenCalledTimes(2);
  });

  it("names what blocks an approval, and nothing but a clear, real, current one gets through", () => {
    const a = { ...base, status: "submitted" as const, documents: allDocs, backgroundCheck: "clear" as const };
    const today = "2027-01-05";
    expect(approvalBlock(a, "live", today)).toBeNull();
    expect(approvalBlock({ ...a, licenseExpires: "2027-01-05" }, "live", today)).toBe("The license has expired");
    expect(approvalBlock({ ...a, insuranceExpires: null }, "live", today)).toBe("The insurance has expired");
    expect(approvalBlock({ ...a, documents: {} }, "live", today)).toBe("A photo is missing");
    expect(approvalBlock(a, "off", today)).toBe("Background checks are off");
    expect(approvalBlock({ ...a, testCheck: true }, "live", today)).toBe("Waiting on the background check");
    for (const status of CHECKS.filter((c) => c !== "clear")) expect(approvalBlock({ ...a, backgroundCheck: status }, "live", today)).toBe("Waiting on the background check");
    for (const status of CHECKS) expect(checkCopy(status, "live").body.length).toBeGreaterThan(10);
  });

  it("starts a check, says why it couldn't, and doesn't offer Decline while Checkr's notices are due", async () => {
    const view = await review();
    mockApi.start.mockResolvedValueOnce({ ok: false, message: "Checkr isn't connected yet." });
    await fireEvent.press(await view.findByTestId("check-start"));
    expect(await view.findByText("Checkr isn't connected yet.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("check-start"));
    await waitFor(() => expect(mockApi.start).toHaveBeenCalledTimes(2));
    await view.unmount();
    const looking = await review({ backgroundCheck: "review" });
    expect(await looking.findByText("Needs a look on Checkr")).toBeOnTheScreen();
    expect(looking.queryByTestId("review-decline")).toBeNull();
  });

  it("shows the photos, says which one is missing, and tries again when one doesn't load", async () => {
    mockApi.links.mockImplementationOnce(async (paths) => paths.map((_, i) => (i === 0 ? null : "https://signed.example/x")));
    const { registration: _gone, ...four } = allDocs;
    const view = await review({ documents: four });
    expect(await view.findByText("Didn't load. Tap to try again")).toBeOnTheScreen();
    expect(view.getByText("Registration: missing")).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText("Their face didn't load. Try again"));
    expect(await view.findByLabelText("Their face")).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText("License, front"));
    expect(await view.findByTestId("photo-viewer")).toBeOnTheScreen();
  });

  it("approves a new insurance card, or sends it back with a reason", async () => {
    mockApi.list.mockResolvedValue([]);
    const renewal = readRenewal({ user_id: "u2", kind: "insurance", expires: "2099-02-01", photos: ["u2/i.jpg"], status: "submitted", sent_at: "2026-12-23T17:00:00Z", driver_applications: { legal_name: "Dana Driver" } });
    mockApi.renewals.mockResolvedValue([renewal]);
    const view = await render(<ThemeProvider scheme="dark"><Approvals /></ThemeProvider>);
    expect(await view.findByText("They say it's good until Feb 1, 2099. Check that against the photo.")).toBeOnTheScreen();
    mockApi.decideRenewal.mockResolvedValueOnce("The driver sent a newer one. Refresh to see it.");
    await fireEvent.press(view.getByTestId("renewal-approve"));
    expect(await view.findByText("The driver sent a newer one. Refresh to see it.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("renewal-return"));
    expect(view.getByTestId("renewal-return-yes")).toBeDisabled();
    await fireEvent.changeText(view.getByTestId("renewal-note"), "Too dark to read");
    await fireEvent.press(view.getByTestId("renewal-return-yes"));
    await waitFor(() => expect(mockApi.decideRenewal).toHaveBeenLastCalledWith(renewal, false, "Too dark to read"));
    mockApi.renewals.mockResolvedValue([]);
  });

  it("sends it back only with a reason", async () => {
    const view = await review();
    await fireEvent.press(await view.findByTestId("review-change"));
    expect(view.getByTestId("review-note-next")).toBeDisabled();
    await fireEvent.changeText(view.getByTestId("review-note"), "The insurance photo is blurry");
    await fireEvent.press(view.getByTestId("review-note-next"));
    await fireEvent.press(view.getByTestId("review-yes"));
    await waitFor(() => expect(mockApi.review).toHaveBeenCalledWith("u1", "needs_changes", "The insurance photo is blurry"));
  });

  it("says when the list didn't load, and never calls that empty", async () => {
    mockApi.list.mockResolvedValue(null);
    const view = await render(<ThemeProvider scheme="dark"><Approvals /></ThemeProvider>);
    expect(await view.findByText("Applications didn't load")).toBeOnTheScreen();
    expect(view.queryByTestId("approvals-empty")).toBeNull();
  });
});

describe("what people type", () => {
  it("reads dates and phone numbers however they're written, and refuses ones that aren't real", () => {
    expect(["3/9/2029", "03-09-2029", " 3.9.2029 "].map(parseDay)).toEqual(["2029-03-09", "2029-03-09", "2029-03-09"]);
    expect(["2/30/2029", "13/1/2029", "3/9/29", "soon", ""].map(parseDay)).toEqual([null, null, null, null, null]);
    expect(["0", "03", "030", "03092029"].map(typeDay)).toEqual(["0", "03", "03/0", "03/09/2029"]);
    // One key at a time, the way a phone sends it.
    const type = (keys: string) => [...keys].reduce((field, key) => typeDay(field + key), "");
    expect(["01312099", "01/31/2099", "3/9/2029"].map(type)).toEqual(["01/31/2099", "01/31/2099", "3/9/2029"]);
    expect(typeDay("01/31/209")).toBe("01/31/209");
    expect(showDay("2029-03-09")).toBe("3/9/2029");
    expect(["949-555-0100", "+1 949 555 0100", "555-0100"].map(phoneDigits)).toEqual(["9495550100", "9495550100", null]);
    expect(showPhone("9495550100")).toBe("(949) 555-0100");
  });

  it("reads a row, and ignores what it doesn't know", () => {
    expect(readApplication({ user_id: "u", status: "odd", driver_documents: [{ kind: "insurance", storage_path: "u/i.jpg" }, { kind: "other", storage_path: "x" }] }))
      .toMatchObject({ status: "draft", documents: { insurance: "u/i.jpg" }, vehicleType: null });
    expect(readApplication({})).toBeNull();
    // A status this version doesn't know can't look like clear.
    expect(readApplication({ user_id: "u", background_check: "passed" })?.backgroundCheck).toBe("not_started");
    expect(readRenewal({ user_id: "u", kind: "passport", expires: "2099-01-01", sent_at: "x" })).toBeNull();
  });
});
