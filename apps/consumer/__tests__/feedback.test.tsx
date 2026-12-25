import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { FeedbackHost, openFeedback } from "@/feedback/FeedbackHost";
import { flushFeedback, useFeedback } from "@/feedback/send";
import { forgetTrail, noteError, noteScreen, screenName, trail } from "@/feedback/trail";
import { useSession } from "@/store/session";

const mockRpc = jest.fn();
const mockUpload = jest.fn();
const mockSnap = jest.fn();
let mockPath = "/track";
jest.mock("@/lib/supabase", () => ({ supabase: {
  rpc: (...a: unknown[]) => mockRpc(...a),
  auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }) },
  storage: { from: () => ({ upload: (...a: unknown[]) => mockUpload(...a) }) },
} }));
jest.mock("@/feedback/snap", () => ({ snapScreen: () => mockSnap() }));
jest.mock("expo-router", () => ({ usePathname: () => mockPath, useGlobalSearchParams: () => ({ id: "3f2c0000-0000-4000-8000-000000000001" }) }));
jest.mock("react-native-screens", () => ({ FullWindowOverlay: ({ children }: { children: unknown }) => children }));

const sent = () => mockRpc.mock.calls.filter((c) => c[0] === "send_feedback").map((c) => c[1]);
const server = (answer: unknown) => mockRpc.mockImplementation(async (name: string) => (name === "feedback_open" ? { data: true, error: null, status: 200 } : answer));
const OK = { data: "id", error: null, status: 200 };

beforeEach(() => {
  mockRpc.mockReset(); mockUpload.mockReset(); mockSnap.mockReset(); forgetTrail();
  mockUpload.mockResolvedValue({ error: null }); mockSnap.mockResolvedValue("file:///screen.jpg");
  global.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(4) })) as never;
  server(OK);
  useFeedback.setState({ open: true, waiting: [], install: "phone" });
  useSession.setState({ session: { user: { id: "me" } } as never });
});

async function write(words: string) {
  await render(<FeedbackHost />);
  await act(async () => { openFeedback(); });
  await fireEvent.changeText(await screen.findByTestId("feedback-message"), words);
}

it("isn't there until the server says so", async () => {
  useFeedback.setState({ open: false });
  await render(<FeedbackHost />);
  expect(screen.queryByTestId("feedback-tab")).toBeNull();
});

it("puts nothing over the app but the tab", async () => {
  await render(<FeedbackHost />);
  const { StyleSheet } = require("react-native");
  const top = screen.toJSON() as unknown as { props: { style: unknown } };
  expect(StyleSheet.flatten(top.props.style)).toMatchObject({ position: "absolute", width: 26, height: 60 });
});

it("sends what they said, with the screen, a picture, and what just broke", async () => {
  noteScreen("/"); noteError(new TypeError("map failed for a@b.co at 949-555-0100"));
  await write("The map is blank");
  await fireEvent.press(screen.getByTestId("feedback-send"));
  expect(await screen.findByText("Thank you")).toBeOnTheScreen();
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ p_install: "phone", p_kind: "problem", p_message: "The map is blank", p_screen: "/track", p_context: { errors: ["TypeError: map failed for [email] at [number]"], trail: ["/"], online: true } });
  expect(sent()[0].p_photo).toBe(`me/${sent()[0].p_id}.jpg`);
});

it("leaves the picture out when asked, and asks for words before sending", async () => {
  await write("  ");
  await fireEvent.press(screen.getByTestId("feedback-send"));
  expect(await screen.findByText("Add a few words first.")).toBeOnTheScreen();
  expect(sent()).toHaveLength(0);
  await fireEvent.press(screen.getByTestId("feedback-idea"));
  await fireEvent.press(screen.getByTestId("feedback-photo"));
  await fireEvent.changeText(screen.getByTestId("feedback-message"), "Bigger buttons");
  await fireEvent.press(screen.getByTestId("feedback-send"));
  await screen.findByText("Thank you");
  expect(sent()[0]).toMatchObject({ p_kind: "idea", p_photo: null });
  expect(mockUpload).not.toHaveBeenCalled();
});

it("keeps it with no signal, and sends the same one later", async () => {
  mockRpc.mockImplementation(async () => { throw new Error("offline"); });
  await write("Lost it");
  await fireEvent.press(screen.getByTestId("feedback-send"));
  expect(await screen.findByText("Saved on this phone")).toBeOnTheScreen();
  const id = useFeedback.getState().waiting[0]!.id;
  mockRpc.mockClear(); server(OK);
  await act(async () => { await flushFeedback(); });
  expect(sent().map((n) => n.p_id)).toEqual([id]);
  expect(useFeedback.getState().waiting).toEqual([]);
});

it("says why when the server says no, and keeps their words", async () => {
  server({ data: null, error: { code: "54000", message: "Please sign in to send more, or call us." }, status: 400 });
  await write("Again");
  await fireEvent.press(screen.getByTestId("feedback-send"));
  expect(await screen.findByText("Please sign in to send more, or call us.")).toBeOnTheScreen();
  expect(screen.getByTestId("feedback-message").props.value).toBe("Again");
  expect(useFeedback.getState().waiting).toEqual([]);
});

it("offers no picture to someone who isn't signed in", async () => {
  useSession.setState({ session: null });
  await write("I can't sign in");
  expect(screen.queryByTestId("feedback-photo")).toBeNull();
});

it("remembers screens, not which order", async () => {
  expect(screenName("/receipt/3f2c0000-0000-4000-8000-000000000001?x=1")).toBe("/receipt/:id");
  for (let i = 0; i < 12; i += 1) noteScreen(`/s${i}`);
  await waitFor(() => expect(trail().before).toHaveLength(8));
});
