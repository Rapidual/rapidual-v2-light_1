import { limitFor, steadyFetch } from "@/lib/steadyFetch";
import { noAnswer, OFFLINE, saidWhy } from "@/lib/saidWhy";

jest.mock("@/lib/env", () => ({ env: { supabaseUrl: "https://x.test", supabaseAnonKey: "k", mapboxToken: "", stripeKey: "" } }));

const real = globalThis.fetch;
const call = jest.fn();
beforeEach(() => { jest.useFakeTimers(); call.mockReset(); globalThis.fetch = call as unknown as typeof fetch; });
afterEach(() => { jest.useRealTimers(); globalThis.fetch = real; });
const dropped = () => new TypeError("Network request failed");
const reply = (status: number, body = "") => ({ status, ok: status < 300, body, clone() { return { ...this }; } });
const settle = async <T,>(p: Promise<T>) => { const out = p.then((v) => ({ v }), (e: Error) => ({ e })); await jest.runAllTimersAsync(); return out; };

it("asks again for a read that drops", async () => {
  call.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped()).mockResolvedValueOnce(reply(200));
  expect(await settle(steadyFetch("https://x.test/rest/v1/orders"))).toMatchObject({ v: { status: 200 } });
  expect(call).toHaveBeenCalledTimes(3);
});

it("gives up on a read after three tries", async () => {
  call.mockRejectedValue(dropped());
  expect(await settle(steadyFetch("https://x.test/rest/v1/orders"))).toMatchObject({ e: { message: "Network request failed" } });
  expect(call).toHaveBeenCalledTimes(3);
});

it.each(["POST", "PATCH", "DELETE"])("never repeats a %s by itself", async (method) => {
  call.mockRejectedValue(dropped());
  expect(await settle(steadyFetch("https://x.test/rest/v1/orders", { method }))).toHaveProperty("e");
  expect(call).toHaveBeenCalledTimes(1);
});

it("stops waiting for a server that never answers", async () => {
  call.mockImplementation((_url: string, init: RequestInit) => new Promise((_ok, no) => init.signal!.addEventListener("abort", () => no(new Error("Aborted")))));
  const out = await settle(steadyFetch("https://x.test/functions/v1/request-pickup", { method: "POST" }));
  expect(out).toMatchObject({ e: { message: "Network request timed out" } });
  expect(noAnswer((out as { e: Error }).e)).toBe(true);
});

it("a read gives up in 20 seconds, however many tries it had", async () => {
  call.mockImplementation((_url: string, init: RequestInit) => new Promise((_ok, no) => init.signal!.addEventListener("abort", () => no(new Error("Aborted")))));
  const start = Date.now(); let took = 0;
  const p = steadyFetch("https://x.test/rest/v1/orders").catch(() => { took = Date.now() - start; });
  await jest.runAllTimersAsync(); await p;
  expect(took).toBeGreaterThan(9_000);
  expect(took).toBeLessThanOrEqual(20_100);
});

it("asks again when the server's front door says nobody's home, and only for a read", async () => {
  call.mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200));
  expect(await settle(steadyFetch("https://x.test/rest/v1/orders"))).toMatchObject({ v: { status: 200 } });
  call.mockReset(); call.mockResolvedValue(reply(503));
  expect(await settle(steadyFetch("https://x.test/rest/v1/orders", { method: "POST" }))).toMatchObject({ v: { status: 503 } });
  expect(call).toHaveBeenCalledTimes(1);
});

it("the database library doesn't add its own tries on top of ours", async () => {
  const { supabase } = jest.requireActual("@/lib/supabase") as typeof import("@/lib/supabase");
  call.mockRejectedValue(dropped());
  const out = Promise.resolve(supabase.from("orders").select("id"));
  await jest.advanceTimersByTimeAsync(20_000);
  expect((await out).data).toBeNull();
  expect(call.mock.calls.filter(([url]) => String(url).includes("/rest/v1/"))).toHaveLength(3);
});

it("a caller that cancels is left alone", async () => {
  const stop = new AbortController();
  call.mockImplementation(() => { stop.abort(); return Promise.reject(new Error("Aborted")); });
  expect(await settle(steadyFetch("https://x.test/rest/v1/x", { signal: stop.signal }))).toMatchObject({ e: { message: "Aborted" } });
  expect(call).toHaveBeenCalledTimes(1);
});

it("payments and photos get longer than a read", () => {
  expect(limitFor("https://x.test/rest/v1/a")).toBeLessThan(limitFor("https://x.test/functions/v1/a"));
  expect(limitFor("https://x.test/functions/v1/a")).toBeLessThan(limitFor("https://x.test/storage/v1/object/a"));
});

it.each([
  [{ message: "TypeError: Network request failed" }, OFFLINE],
  [{ name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" }, OFFLINE],
  [{ code: "23505", message: 'duplicate key value violates unique constraint "orders_pkey"' }, "Nope."],
  [{ code: "42501", message: "permission denied for table orders" }, "Nope."],
  [{ code: "P0001", message: "That day is full" }, "That day is full."],
  [{ code: "P0001", message: "You already used that code." }, "You already used that code."],
  [null, "Nope."],
  [{ message: "" }, "Nope."],
  // An outage page and a crash have no code. Neither is ours to show.
  [{ message: "oops" }, "Nope."],
  [new TypeError("object is not iterable"), "Nope."],
])("%j becomes words a person can use", (error, words) => {
  expect(saidWhy(error, "Nope.")).toBe(words);
});

describe("the same question twice at once", () => {
  const orders = "https://x.test/rest/v1/orders?select=id";
  const later = () => { let answer!: (v: unknown) => void; call.mockImplementationOnce(() => new Promise((ok) => { answer = ok; })); return (v: unknown) => answer(v); };
  it("is asked once, and both get their own copy", async () => {
    const answer = later();
    const both = Promise.all([steadyFetch(orders), steadyFetch(orders)]);
    answer(reply(200, "a"));
    const [one, two] = await both;
    expect(call).toHaveBeenCalledTimes(1);
    expect(one).not.toBe(two);
    // Once it's answered, the next one is new.
    call.mockResolvedValueOnce(reply(200, "b"));
    expect(await steadyFetch(orders)).toMatchObject({ body: "b" });
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("is asked again after a change, even while the first is on its way", async () => {
    const answer = later();
    const before = steadyFetch(orders);
    call.mockResolvedValueOnce(reply(201)).mockResolvedValueOnce(reply(200, "new"));
    await steadyFetch("https://x.test/rest/v1/orders", { method: "POST", body: "{}" });
    expect(await steadyFetch(orders)).toMatchObject({ body: "new" });
    answer(reply(200, "old"));
    expect(await before).toMatchObject({ body: "old" });
  });
  it("isn't shared between two people, or for anything that changes something", async () => {
    call.mockResolvedValue(reply(200));
    await Promise.all([steadyFetch(orders, { headers: { authorization: "Bearer a" } }), steadyFetch(orders, { headers: { authorization: "Bearer b" } })]);
    expect(call).toHaveBeenCalledTimes(2);
    call.mockClear();
    await Promise.all([1, 2].map(() => steadyFetch("https://x.test/rest/v1/rpc/book_rewash", { method: "POST", body: "{}" })));
    expect(call).toHaveBeenCalledTimes(2);
    call.mockClear();
    await Promise.all([1, 2].map(() => steadyFetch("https://x.test/rest/v1/rpc/live_stores", { method: "POST", body: "{}" })));
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("a failure is everyone's, and the next one starts over", async () => {
    call.mockResolvedValue(reply(500));
    const [a, b] = await Promise.all([steadyFetch(orders), steadyFetch(orders)]);
    expect([a.status, b.status, call.mock.calls.length]).toEqual([500, 500, 1]);
    await steadyFetch(orders);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
