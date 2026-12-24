import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import type { DriverApplication } from "@/lib/driverApplication";

const mockReplace = jest.fn();
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn(), canGoBack: () => true }), useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
const mockApi = { mine: jest.fn(), save: jest.fn(async (_f: unknown): Promise<string | null> => null), add: jest.fn(async (): Promise<string | null> => null), submit: jest.fn(async (): Promise<string | null> => null), list: jest.fn(), review: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), url: jest.fn(async () => "https://signed.example/x") };
jest.mock("@/lib/driverApplication", () => ({
  ...jest.requireActual("@/lib/driverApplication"),
  fetchMyApplication: () => mockApi.mine(), saveApplication: (f: unknown) => mockApi.save(f), addDocument: () => mockApi.add(), submitApplication: () => mockApi.submit(),
  fetchApplications: () => mockApi.list(), reviewApplication: (...a: unknown[]) => mockApi.review(...a), documentUrl: () => mockApi.url(),
}));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file://photo.jpg" }));

import Approvals from "../app/(admin)/(tabs)/approvals";
import BecomeADriver from "../app/become-a-driver";
import { DOCUMENTS, parseDay, phoneDigits, readApplication, showDay, showPhone, typeDay } from "@/lib/driverApplication";

const base: DriverApplication = {
  userId: "u1", status: "draft", legalName: "Ana Applicant", phone: "9495550100", vehicleType: "suv", make: "Honda", model: "CR-V", year: 2021, color: "Blue", plate: "8ABC123",
  licenseExpires: "2099-01-31", insuranceExpires: "2099-01-31", backgroundCheck: "not_started", note: null, submittedAt: null, documents: {},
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

describe("reviewing an application", () => {
  const review = async (over: Partial<DriverApplication> = {}) => {
    mockApi.list.mockResolvedValue([{ ...base, status: "submitted", submittedAt: "2026-12-23T17:00:00Z", documents: allDocs, ...over }]);
    return render(<ThemeProvider scheme="dark"><Approvals /></ThemeProvider>);
  };

  it("needs the background check confirmed, then a clear yes", async () => {
    const view = await review();
    expect(await view.findByText("2021 Blue Honda CR-V (SUV)")).toBeOnTheScreen();
    // The year decides whether a license is still good.
    expect(view.getAllByText("Jan 31, 2099")).toHaveLength(2);
    expect(view.getByTestId("review-approve")).toBeDisabled();
    await fireEvent.press(view.getByTestId("background-checked"));
    await fireEvent.press(view.getByTestId("review-approve"));
    expect(mockApi.review).not.toHaveBeenCalled();
    mockApi.review.mockResolvedValueOnce("Someone else has to review your application");
    await fireEvent.press(view.getByTestId("review-yes"));
    expect(await view.findByText("Someone else has to review your application")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("review-yes"));
    await waitFor(() => expect(mockApi.review).toHaveBeenLastCalledWith("u1", "approved", "", true));
    expect(mockApi.list).toHaveBeenCalledTimes(2);
  });

  it("can't approve an expired license or a missing photo", async () => {
    const view = await review({ licenseExpires: "2020-01-01" });
    await fireEvent.press(await view.findByTestId("background-checked"));
    expect(view.getByText("Something is missing or expired")).toBeOnTheScreen();
    expect(view.getByTestId("review-approve")).toBeDisabled();
  });

  it("sends it back only with a reason", async () => {
    const view = await review();
    await fireEvent.press(await view.findByTestId("review-change"));
    expect(view.getByTestId("review-note-next")).toBeDisabled();
    await fireEvent.changeText(view.getByTestId("review-note"), "The insurance photo is blurry");
    await fireEvent.press(view.getByTestId("review-note-next"));
    await fireEvent.press(view.getByTestId("review-yes"));
    await waitFor(() => expect(mockApi.review).toHaveBeenCalledWith("u1", "needs_changes", "The insurance photo is blurry", false));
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
  });
});
