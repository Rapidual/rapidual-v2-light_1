import AsyncStorage from "@react-native-async-storage/async-storage";
import { forgetLastSeen, keep, useLastSeen } from "@/lib/lastSeen";
import { steadyFetch } from "@/lib/steadyFetch";
import { useOnline } from "@/store/online";

const real = globalThis.fetch;
const call = jest.fn();
const URL_ = "https://x.test/rest/v1/orders?select=id&user_id=eq.a";
const token = (sub: string) => `Bearer h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
const read = (who = "a", over: Record<string, string> = {}) => steadyFetch(URL_, { headers: { authorization: token(who), [keep[0]]: keep[1], ...over } });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settle = async <T,>(p: Promise<T>) => { const out = p.then((v) => ({ v, e: null }), (e: Error) => ({ v: null, e })); await jest.advanceTimersByTimeAsync(60_000); return out; };

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date("2026-12-28T20:00:00Z") });
  call.mockReset(); globalThis.fetch = call as unknown as typeof fetch;
  await AsyncStorage.clear(); useLastSeen.setState({ at: null }); useOnline.setState({ online: true });
});
afterEach(() => { jest.useRealTimers(); globalThis.fetch = real; });
const saw = async (who = "a") => { call.mockResolvedValueOnce(answer([{ id: "1" }])); await settle(read(who)); call.mockReset(); };

it("shows the last answer when the server can't be reached, and says when it's from", async () => {
  await saw();
  const then = useLastSeen.getState().at;
  expect(then).toBeNull();
  call.mockRejectedValue(new TypeError("Network request failed"));
  const { v } = await settle(read());
  expect(await v!.json()).toEqual([{ id: "1" }]);
  expect(useLastSeen.getState().at).toBe(Date.parse("2026-12-28T20:00:00Z"));
});

it("doesn't wait at all when the phone knows it's offline", async () => {
  await saw();
  useOnline.setState({ online: false });
  expect((await settle(read())).v!.status).toBe(200);
  expect(call).not.toHaveBeenCalled();
});

it("goes back to fresh, and asks the screen to refresh, once the server answers", async () => {
  await saw();
  call.mockRejectedValue(new TypeError("Network request failed"));
  await settle(read());
  const { back } = useLastSeen.getState();
  call.mockReset(); call.mockResolvedValue(answer([{ id: "2" }]));
  expect(await (await settle(read())).v!.json()).toEqual([{ id: "2" }]);
  expect(useLastSeen.getState()).toMatchObject({ at: null, back: back + 1 });
});

it("fails like before when there's nothing from last time", async () => {
  call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(read())).e).toBeInstanceOf(TypeError);
  expect(useLastSeen.getState().at).toBeNull();
});

it("never shows one customer another's, or anything after sign-out", async () => {
  await saw("a");
  call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(read("b"))).e).toBeInstanceOf(TypeError);
  await forgetLastSeen();
  expect((await settle(read("a"))).e).toBeInstanceOf(TypeError);
});

it("keeps nothing the server refused, and drops what's two weeks old", async () => {
  call.mockResolvedValueOnce(answer({ message: "no" }, 401)); await settle(read()); call.mockReset();
  call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(read())).e).toBeInstanceOf(TypeError);
  call.mockReset(); await saw();
  jest.setSystemTime(new Date("2027-01-20T20:00:00Z"));
  call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(read())).e).toBeInstanceOf(TypeError);
});

it("only answers a read that asked for it, and never tells the server", async () => {
  await saw();
  call.mockResolvedValueOnce(answer([])); await settle(read());
  expect(new Headers((call.mock.calls[0]![1] as RequestInit).headers).has(keep[0])).toBe(false);
  call.mockReset(); call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(steadyFetch(URL_, { headers: { authorization: token("a") } }))).e).toBeInstanceOf(TypeError);
});

it("doesn't mix up one row with a list of one", async () => {
  await saw();
  call.mockRejectedValue(new TypeError("Network request failed"));
  expect((await settle(read("a", { accept: "application/vnd.pgrst.object+json" }))).e).toBeInstanceOf(TypeError);
});
