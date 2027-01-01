import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } } }));
let mockTab = "papers";
const mockPush = jest.fn(), mockSet = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), setParams: mockSet, canGoBack: () => true }), useLocalSearchParams: () => ({ tab: mockTab }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file:///card.jpg" }));
const mockUpload = jest.fn(async (_n: string, _u: string, bucket: string) => ({ path: `me/${bucket}.jpg` }) as { path: string } | { problem: string });
jest.mock("@/lib/driverApplication", () => ({ ...jest.requireActual("@/lib/driverApplication"), uploadDriverPhoto: (n: string, u: string, b: string) => mockUpload(n, u, b) }));
jest.mock("@/lib/live", () => ({ ownerId: async () => "me" }));
let mockId = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `r${++mockId}` }));

import DriverRecords from "../app/(admin)/driver-records/[tab]";
import Benefits from "../app/(drive)/benefits";
import Incident from "../app/(drive)/incident";
import PapersScreen from "../app/(drive)/papers";
import { hours, quarterName } from "@/staff/data/benefits";
import { addDays, pacificDate, yearDayLabel } from "@rapidual/shared";

const today = pacificDate();
const papers = (over = {}) => ({ license: addDays(today, 400), insurance: addDays(today, 200), lack: null, gate: true, payout: "ready", applied: false, waiting: [], ...over });
const quarter = (over = {}) => ({ quarter: "2027-01-01", ends: "2027-03-31", closed: false, minutes: 9000, half_minutes: 11572, full_minutes: 19286, weekly_hours: 11.7, tier: 0, half_cents: 97416, full_cents: 194832, amount_cents: 0, last_day: "2099-04-30", pay_by: "2027-04-15", proof: null, paid: null, ...over });
const person = (over = {}) => ({ driver_id: "d1", name: "Dana Lee", phone: "7145550101", ...over });
const boards = (over = {}) => { mockAnswers.papers_board = { on: false, today, drivers: [] }; mockAnswers.benefits_board = { on: true, premiums: [{ year: 2027, monthly_cents: 79200, source: "Covered California" }], needs_year: null, quarters: [] }; mockAnswers.incident_board = { on: true, reports: [] }; Object.assign(mockAnswers, over); };
beforeEach(() => { jest.clearAllMocks(); mockId = 0; mockTab = "papers"; for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("a driver's documents", () => {
  it("says they're good, or exactly what stops them", async () => {
    mockAnswers.my_papers = papers({ insurance: addDays(today, 7) });
    const a = await render(<PapersScreen />);
    expect(await screen.findByTestId("papers-good")).toBeOnTheScreen();
    expect(screen.getByText(`Ends ${yearDayLabel(addDays(today, 7))}, in 7 days`)).toBeOnTheScreen();
    await a.unmount();
    mockAnswers.my_papers = papers({ insurance: null, lack: "no_insurance" });
    await render(<PapersScreen />);
    expect(await screen.findByTestId("papers-stopped")).toHaveTextContent(/can't get new stops/);
    expect(screen.getByText("We haven't checked it yet")).toBeOnTheScreen();
  });
  it("doesn't stop anyone for a missing one while the gate is off", async () => {
    mockAnswers.my_papers = papers({ insurance: null, lack: "no_insurance", gate: false, payout: "off" });
    await render(<PapersScreen />);
    expect(await screen.findByTestId("papers-good")).toBeOnTheScreen();
    expect(screen.queryByTestId("papers-payout")).toBeNull();
  });
});

describe("the health stipend", () => {
  it("names quarters and hours the way people say them", () => { expect([quarterName("2027-01-01"), quarterName("2026-10-01"), hours(11572)]).toEqual(["January to March 2027", "October to December 2026", "192.8 hours"]); });
  it("says how many more hours, and what they'd get", async () => {
    mockAnswers.my_health = { on: true, now: quarter(), before: null };
    await render(<Benefits />);
    expect(await screen.findByText("Nothing yet")).toBeOnTheScreen();
    expect(screen.getByText(/42\.8 hours more by .* makes it \$974\.16/)).toBeOnTheScreen();
  });
  it("sends proof for a finished quarter, once a photo is there", async () => {
    mockAnswers.my_health = { on: true, now: quarter({ quarter: "2027-04-01", minutes: 0 }), before: quarter({ closed: true, tier: 100, amount_cents: 194832, minutes: 20000 }) };
    mockAnswers.send_health_proof = null;
    await render(<Benefits />);
    expect(await screen.findByText("$1,948.32 is yours")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("proof-add-2027-01-01"));
    await fireEvent.press(screen.getByTestId("proof-send"));
    expect(mockRpc).not.toHaveBeenCalledWith("send_health_proof", expect.anything());
    await act(async () => { await fireEvent.press(screen.getByTestId("photo-add")); });
    await act(async () => { await fireEvent.press(screen.getByTestId("proof-send")); });
    expect(mockUpload).toHaveBeenCalledWith("photo-1", "file:///card.jpg", "driver-health");
    expect(mockRpc).toHaveBeenCalledWith("send_health_proof", { p_quarter: "2027-01-01", p_photos: ["me/driver-health.jpg"] });
  });
});

describe("an accident", () => {
  it("puts 911 first, and sends one report however many tries it takes", async () => {
    mockAnswers.my_incidents = { on: true, insurer: "Test Mutual", insurer_phone: "9495550100", reports: [] };
    await render(<Incident />);
    expect(await screen.findByTestId("incident-911")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("happened-crash"));
    await fireEvent.press(screen.getByTestId("hurt-me"));
    await fireEvent.press(screen.getByTestId("incident-care"));
    await fireEvent.changeText(screen.getByTestId("incident-place"), "Jamboree at Main");
    await fireEvent.changeText(screen.getByTestId("incident-details"), "A car hit my door.");
    await act(async () => { await fireEvent.press(screen.getByTestId("incident-send")); });
    expect(screen.getByTestId("incident-problem")).toBeOnTheScreen();
    mockAnswers.report_incident = "i1";
    await act(async () => { await fireEvent.press(screen.getByTestId("incident-send")); });
    const sent = mockRpc.mock.calls.filter(([n]) => n === "report_incident").map(([, a]) => a as { p: Record<string, unknown>; p_request: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.p_request).toBe(sent[1]!.p_request);
    expect(sent[1]!.p).toMatchObject({ kind: "crash", hurt: "me", care: true, police: false, place: "Jamboree at Main" });
    expect(await screen.findByTestId("incident-sent")).toHaveTextContent(/Test Mutual/);
  });
});

describe("Ops", () => {
  it("shows who the gate would stop before it's turned on, and takes the dates off their cards", async () => {
    boards({ papers_board: { on: false, today, drivers: [person({ ...papers({ license: null, insurance: null, lack: "no_license", payout: "none" }), stops: 2 })] }, record_driver_papers: null });
    await render(<DriverRecords />);
    expect(await screen.findByTestId("gate-off")).toHaveTextContent(/would stop one driver/);
    expect(screen.getByTestId("papers-stops-d1")).toHaveTextContent(/2 stops on days they can't drive/);
    await fireEvent.press(screen.getByTestId("papers-open-d1"));
    await fireEvent.changeText(screen.getByTestId("papers-license"), "3/9/2031");
    await fireEvent.press(screen.getByTestId("papers-save"));
    expect(mockRpc).not.toHaveBeenCalledWith("record_driver_papers", expect.anything());
    await fireEvent.changeText(screen.getByTestId("papers-insurance"), "9/15/2030");
    await act(async () => { await fireEvent.press(screen.getByTestId("papers-save")); });
    expect(mockRpc).toHaveBeenCalledWith("record_driver_papers", { p_driver: "d1", p_license: "2031-03-09", p_insurance: "2030-09-15", p_note: "" });
  });
  it("approves coverage, with what it pays on the button", async () => {
    mockTab = "health";
    boards({ benefits_board: { on: true, premiums: [], needs_year: 2028, quarters: [{ quarter: "2027-01-01", drivers: [{ ...quarter({ closed: true, tier: 50, amount_cents: 97416, proof: { status: "submitted", note: null, sent_at: "2027-04-02T10:00:00Z" } }), ...person(), on: true, photos: ["d1/a.jpg"] }] }] }, review_health_proof: null, save_health_premium: null });
    await render(<DriverRecords />);
    const yes = await screen.findByTestId("health-approve");
    expect(yes).toHaveTextContent("Approve, and add $974.16");
    await act(async () => { await fireEvent.press(yes); });
    expect(mockRpc).toHaveBeenCalledWith("review_health_proof", { p_driver: "d1", p_quarter: "2027-01-01", p_sent_at: "2027-04-02T10:00:00Z", p_approve: true, p_note: "" });
    await fireEvent.changeText(screen.getByTestId("premium-amount"), "810");
    await fireEvent.changeText(screen.getByTestId("premium-source"), "Covered California");
    await act(async () => { await fireEvent.press(screen.getByTestId("premium-save")); });
    expect(mockRpc).toHaveBeenCalledWith("save_health_premium", { p_year: 2028, p_cents: 81000, p_source: "Covered California" });
  });
  it("keeps every step of an accident", async () => {
    mockTab = "accidents";
    boards({ incident_board: { on: true, reports: [{ id: "i1", happened_at: "2027-01-05T18:00:00Z", kind: "crash", hurt: "me", care: true, police: true, place: "Jamboree at Main", details: "A car hit my door.", others: null, photos: [], doing: "stop", status: "new", claim_number: null, driver_name: "Dana Lee", phone: null, log: [{ status: "new", at: "2027-01-05T18:01:00Z", by: "Dana Lee" }] }] }, update_incident: null });
    await render(<DriverRecords />);
    expect(await screen.findByText("The driver is hurt, a doctor is involved, the police came")).toBeOnTheScreen();
    expect(screen.getByText("On a stop for us when it happened.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("accident-insurer-i1"));
    await fireEvent.changeText(screen.getByTestId("accident-claim"), "CLM-1");
    await act(async () => { await fireEvent.press(screen.getByTestId("accident-save")); });
    expect(mockRpc).toHaveBeenCalledWith("update_incident", { p_id: "i1", p_status: "insurer", p_claim: "CLM-1", p_note: "" });
  });
  it("says so on an older server", async () => {
    await render(<DriverRecords />);
    expect(await screen.findByTestId("records-old")).toBeOnTheScreen();
  });
});
