import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a) } }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockHand = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock("@/admin/sameday/export", () => ({ ...jest.requireActual("@/admin/sameday/export"), hand: (...a: unknown[]) => mockHand(...a) }));

import ImpactProof from "../app/(admin)/impact-proof";
import { ImpactCard } from "@/impact/ImpactCard";
import { SavingsCard } from "@/components/SavingsPanel";
import { forgetStory, headline, readStory, useStory } from "@/impact/story";

const metrics = (over = {}) => ({ bags_washed: 4, orders_counted: 2, store_stops_shared: 2, dual_days: 3, dual_days_pending_distance: 1, miles_saved: 7.5, co2_kg: 3, depot_configured: true, factor: { value: 400, source: "US EPA", source_url: "https://www.epa.gov/x" }, ...over });
const story = (over = {}) => ({ on: true, mine: metrics(), trips: [{ day: "2027-01-08", stores: 1, state: "waiting", miles: null }, { day: "2027-01-06", stores: 2, state: "measured", miles: 3.75 }], everyone: null, needs: 5, ...over });
const none = metrics({ dual_days: 0, dual_days_pending_distance: 0, miles_saved: 0, co2_kg: 0 });
beforeEach(() => { jest.clearAllMocks(); forgetStory(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("Home's impact card", () => {
  it("isn't there until it's on", async () => {
    await render(<ImpactCard />);
    await act(async () => undefined);
    expect(screen.queryByTestId("impact-card")).toBeNull();
  });
  it("tells someone new how it works, with no numbers at all", async () => {
    mockAnswers.impact_story = story({ mine: none, trips: [] });
    await render(<ImpactCard />);
    expect(await screen.findByText("One trip, not two")).toBeOnTheScreen();
    expect(screen.getByTestId("impact-card")).not.toHaveTextContent(/\d/);
    await fireEvent.press(screen.getByTestId("impact-card"));
    expect(screen.getByTestId("impact-all-soon")).toHaveTextContent(/once 5 households/);
    await fireEvent.press(screen.getByTestId("impact-stores"));
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/marketplace");
  });
  it("counts trips before WashHQ has an address, and never miles", () => {
    const s = readStory(story({ mine: metrics({ depot_configured: false, dual_days_pending_distance: 3, miles_saved: null, co2_kg: null }) }))!;
    expect(headline(s)).toEqual({ title: "3 shared trips", body: expect.stringContaining("once we can measure them") });
    expect(s.miles).toBeNull();
  });
  it("never reads the server's 0 as a result when nothing was measured", () => {
    expect(readStory(story({ mine: metrics({ dual_days_pending_distance: 3, miles_saved: 0, co2_kg: 0 }) }))!.miles).toBeNull();
    expect(readStory({ on: true, mine: { miles_saved: 4 } })).toBeNull();
  });
  const only = metrics({ dual_days: 1, dual_days_pending_distance: 1, miles_saved: null, co2_kg: null });
  it("calls an estimate an estimate, everywhere it shows", async () => {
    mockAnswers.impact_story = story({ mine: only, trips: [{ day: "2027-01-06", stores: 1, state: "estimated", miles: 3.75 }], estimate: { trips: 1, miles: 3.75, co2_kg: 1.5 } });
    await render(<ImpactCard />);
    expect(await screen.findByText("About 3.8 miles not driven")).toBeOnTheScreen();
    expect(screen.getByTestId("impact-card")).toHaveTextContent(/An estimate, from 1 shared trip/);
    expect(screen.getByTestId("impact-co2")).toHaveTextContent(/About 3\.3.*estimated/);
    expect(screen.getByTestId("impact-card")).not.toHaveTextContent(/real roads\./);
    await fireEvent.press(screen.getByTestId("impact-card"));
    expect(screen.getByTestId("impact-trip-2027-01-06")).toHaveTextContent(/Estimate.*About 3\.8 miles/);
    expect(screen.getByTestId("impact-estimate")).toHaveTextContent(/isn't in the miles above/);
  });
  it("never adds an estimate to what was measured", () => {
    const s = readStory(story({ estimate: { trips: 1, miles: 2, co2_kg: 0.8 } }))!;
    expect(headline(s)).toEqual({ title: "7.5 miles not driven", body: "From 2 shared trips, measured on real roads. 1 more isn't in this yet." });
  });
  it("shows no miles when even the estimate says sharing was longer", () => {
    expect(headline(readStory(story({ mine: only, trips: [], estimate: { trips: 1, miles: -0.4, co2_kg: -0.16 } }))!).title).toBe("1 shared trip");
  });
  it("only says tomorrow when tonight's job has something to measure", () => {
    const say = (state: string) => headline(readStory(story({ mine: only, trips: [{ day: "2027-01-06", stores: 1, state, miles: null }] }))!).body;
    expect(say("waiting")).toMatch(/Check back tomorrow/);
    expect(say("unmeasured")).toMatch(/couldn't measure the miles, so we don't show any/);
  });
  it("says so when sharing was longer", () => { expect(headline(readStory(story({ mine: metrics({ miles_saved: -1.2, co2_kg: -0.48 }) }))!).body).toMatch(/hasn't been shorter/); });
  it("shows theirs, everyone's, and the trips behind it", async () => {
    mockAnswers.impact_story = story({ everyone: { trips: 40, waiting: 2, miles: 118.4, co2_kg: 47.36, since: "2027-01-04" } });
    await render(<ImpactCard />);
    expect(await screen.findByText("7.5 miles not driven")).toBeOnTheScreen();
    expect(screen.getByTestId("impact-co2")).toHaveTextContent(/6\.6/);
    expect(screen.getByTestId("impact-everyone")).toHaveTextContent("Orange County so far: 118.4 miles not driven");
    await fireEvent.press(screen.getByTestId("impact-card"));
    expect(screen.getByTestId("impact-trip-2027-01-06")).toHaveTextContent(/3\.8 miles/);
    expect(screen.getByTestId("impact-trip-2027-01-08")).toHaveTextContent(/Measured tonight/);
    expect(screen.getByText(/2 trips aren't measured, so their miles aren't in here/)).toBeOnTheScreen();
    // Kept for the next open, and a bad answer doesn't wipe it.
    expect(useStory.getState().trips).toBe(3);
  });
});

it("says the savings card's water, power, and time are estimates", async () => {
  await render(<SavingsCard bagCount={1} orderTotal={7} />);
  expect(screen.getByTestId("savings-estimates")).toHaveTextContent(/are estimates/);
});

describe("the proof for Ops", () => {
  const row = (over = {}) => ({ day: "2027-01-06", driver: "Dana Lee", laundry: 2, stores: 1, stops: 4, state: "measured", orders: ["Laundry 0001", "Store 0001"], error: null, measured_at: "2027-01-07T10:00:00Z", combined_miles: 10, laundry_miles: 9, store_miles: 6, saved_miles: 5, ...over });
  const proof = (over = {}) => ({ on: false, total: metrics({ dual_days: 2 }), washhq: "Irvine, CA 92614", adds_up: true, homes: 3, needs: 5, rows: [row({ day: "2027-01-08", state: "failed", combined_miles: null, laundry_miles: null, store_miles: null, saved_miles: null }), row()], ...over });
  it("shows the math for each route, and hands over the file", async () => {
    mockAnswers.impact_proof = proof();
    await render(<ImpactProof />);
    expect(await screen.findByText("9 laundry + 6 store − 10 together = 5 miles saved")).toBeOnTheScreen();
    expect(screen.getByText("Not counted. The map couldn't route it")).toBeOnTheScreen();
    expect(screen.getByTestId("proof-adds-up")).toBeOnTheScreen();
    expect(screen.getByText(/at 5 households\. There are 3 so far/)).toBeOnTheScreen();
    await act(async () => { await fireEvent.press(screen.getByTestId("proof-export")); });
    expect(String(mockHand.mock.calls[0]![1])).toContain("Laundry 0001 Store 0001");
  });
  it("keeps an estimate out of the total, and says why", async () => {
    mockAnswers.impact_proof = proof({ rows: [row({ state: "estimated", saved_miles: null, error: "combined:error" })] });
    await render(<ImpactProof />);
    expect(await screen.findByText(/An estimate, and not in the total/)).toBeOnTheScreen();
    expect(screen.getByText("About 9 laundry + 6 store − 10 together")).toBeOnTheScreen();
  });
  it("is loud when the rows don't add up, and plain about the address", async () => {
    mockAnswers.impact_proof = proof({ adds_up: false, total: metrics({ dual_days: 0, depot_configured: false, miles_saved: null }), rows: [] });
    await render(<ImpactProof />);
    expect(await screen.findByTestId("proof-off")).toBeOnTheScreen();
    expect(screen.getByTestId("proof-address")).toHaveTextContent(/Irvine, CA 92614/);
    expect(screen.getByTestId("proof-miles")).toHaveTextContent(/–/);
  });
});
