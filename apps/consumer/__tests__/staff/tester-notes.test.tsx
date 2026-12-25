import { fireEvent, render, screen } from "@testing-library/react-native";
import { TesterNotes } from "@/staff/components/TesterNotes";
import { readNote } from "@/staff/data/feedback";

const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock("expo-router", () => ({ useFocusEffect: (effect: () => void) => require("react").useEffect(effect, [effect]) }));

const row = { id: "n1", created_at: "2027-01-08T17:30:00Z", kind: "problem", message: "The map is blank", screen: "/track", photo_path: null, name: "Casey", phone: null, answer: null, can_answer: true, context: { version: "1.2.0", build: "31", os: "iOS 26.1", online: false, errors: ["TypeError: x"] } };
const server = (list: unknown, save: unknown = { error: null }) => mockRpc.mockImplementation(async (name: string) => (name === "resolve_feedback" ? save : list));
beforeEach(() => mockRpc.mockReset());

it("shows what they said, where, and what broke, and answers them", async () => {
  server({ data: [row], error: null });
  await render(<TesterNotes resolved={false} />);
  expect(await screen.findByText("The map is blank")).toBeOnTheScreen();
  expect(screen.getByText("On /track · 1.2.0 (31), iOS 26.1, offline")).toBeOnTheScreen();
  expect(screen.getByText("Just before: TypeError: x")).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByTestId("note-answer-n1"), "Fixed in the next build");
  await fireEvent.press(screen.getByText("Send and resolve"));
  expect(await screen.findByTestId("notes-empty")).toBeOnTheScreen();
  expect(mockRpc).toHaveBeenCalledWith("resolve_feedback", { p_id: "n1", p_resolved: true, p_answer: "Fixed in the next build" });
});

it("keeps the note when it didn't save, and never calls a failure empty", async () => {
  server({ data: [row], error: null }, { error: { message: "That didn't save. Try again.", code: "P0001" } });
  const view = await render(<TesterNotes resolved={false} />);
  await fireEvent.press(await screen.findByText("Mark resolved"));
  expect(await screen.findByText("That didn't save. Try again.")).toBeOnTheScreen();
  expect(screen.getByText("The map is blank")).toBeOnTheScreen();
  await view.unmount();
  server({ data: null, error: { message: "x" } });
  await render(<TesterNotes resolved={false} />);
  expect(await screen.findByTestId("notes-error")).toBeOnTheScreen();
});

it("offers no answer to someone who wasn't signed in", () => {
  expect(readNote({ ...row, name: null, can_answer: false })).toMatchObject({ name: "Not signed in", canAnswer: false });
  expect(readNote({ id: "x" })).toBeNull();
});
