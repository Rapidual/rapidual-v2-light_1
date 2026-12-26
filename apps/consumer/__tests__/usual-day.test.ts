const mockFetch = jest.fn(), mockSave = jest.fn();
jest.mock("@/data/repo", () => ({ fetchStanding: () => mockFetch(), saveStanding: (s: unknown) => mockSave(s) }));
import { useRecurring } from "@/store/recurring";

const rest = () => new Promise((r) => setTimeout(r, 5));
const day = () => { const { active, weekday, bags } = useRecurring.getState(); return { active, weekday, bags }; };
beforeEach(() => { mockFetch.mockReset(); mockSave.mockReset(); mockSave.mockResolvedValue(true); useRecurring.getState().reset(); });

it("never saves blanks over a day it couldn't read", async () => {
  mockFetch.mockResolvedValue(null);
  await useRecurring.getState().hydrate();
  expect(useRecurring.getState().load).toBe("error");
  useRecurring.getState().change({ active: true });
  await rest();
  expect(mockSave).not.toHaveBeenCalled();
});

it("saves quick taps one at a time and ends on the last one", async () => {
  mockFetch.mockResolvedValue({ active: true, weekday: 4, bags: 1 });
  await useRecurring.getState().hydrate();
  let running = 0, most = 0;
  mockSave.mockImplementation(async () => { running += 1; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 2)); running -= 1; return true; });
  for (const bags of [2, 3, 4]) useRecurring.getState().change({ bags });
  await new Promise((r) => setTimeout(r, 30));
  expect(most).toBe(1);
  expect(mockSave).toHaveBeenLastCalledWith({ active: true, weekday: 4, bags: 4 });
});

it("puts the real day back and says so when a change doesn't save", async () => {
  mockFetch.mockResolvedValue({ active: true, weekday: 4, bags: 3 });
  await useRecurring.getState().hydrate();
  mockSave.mockResolvedValue(false);
  useRecurring.getState().change({ weekday: 1 });
  await rest();
  expect(day()).toEqual({ active: true, weekday: 4, bags: 3 });
  expect(useRecurring.getState().unsaved).toBe(true);
});

it("starts blank for someone who never saved one, and drops an answer for the last person", async () => {
  mockFetch.mockResolvedValue("none");
  await useRecurring.getState().hydrate();
  expect(useRecurring.getState().load).toBe("ready");
  let late: (v: unknown) => void = () => undefined;
  mockFetch.mockReturnValue(new Promise((r) => { late = r; }));
  const asking = useRecurring.getState().hydrate();
  useRecurring.getState().reset();
  late({ active: true, weekday: 5, bags: 4 });
  await asking;
  expect(day()).toEqual({ active: false, weekday: 2, bags: 1 });
});
