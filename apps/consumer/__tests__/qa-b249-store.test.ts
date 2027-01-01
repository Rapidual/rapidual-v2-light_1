/**
 * QA tests for B-249 (PR #58 at a05ee27). Real payments/savedCards code, only supabase.functions.invoke is faked.
 * Test names starting with "[BUG]" assert the CORRECT behavior and fail on a05ee27.
 */
import { renderHook } from "@testing-library/react-native";
import { supabase } from "@/lib/supabase";
import { useWallet } from "@/store/wallet";
import { useLiveHydration } from "@/lib/hydrate";
import { SAMPLE_CARDS } from "../test-fixtures/sample-cards";

jest.mock("@/store/loyalty", () => ({ useLoyalty: { getState: () => ({ hydrate: jest.fn(), reset: jest.fn() }) } }));
jest.mock("@/store/activity", () => ({ useActivity: { getState: () => ({ hydrate: jest.fn(), reset: jest.fn() }) } }));
jest.mock("@/store/recurring", () => ({ useRecurring: { getState: () => ({ hydrate: jest.fn(), reset: jest.fn() }) } }));
jest.mock("@/store/notifications", () => ({ useNotifications: { getState: () => ({ hydrate: jest.fn(), reset: jest.fn() }) } }));
jest.mock("@/store/impact", () => ({ useImpact: { getState: () => ({ hydrate: jest.fn(), reset: jest.fn() }) } }));

const invoke = supabase.functions.invoke as unknown as jest.Mock;
const onAuth = supabase.auth.onAuthStateChange as unknown as jest.Mock;

const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };
const mc = { id: "pm_mc", brand: "Mastercard", last4: "0005", exp: "11/28", isDefault: false };
const amex = { id: "pm_amex", brand: "Amex", last4: "8431", exp: "01/29", isDefault: false };

type Reply = { data: unknown; error: unknown } | Error;
function route(handlers: Record<string, () => Reply | Promise<Reply>>) {
  invoke.mockImplementation(async (name: string, opts: { body: { action: string } }) => {
    expect(name).toBe("stripe-payment-methods");
    const h = handlers[opts.body.action];
    if (!h) throw new Error("unexpected action " + opts.body.action);
    const r = await h();
    if (r instanceof Error) throw r;
    return r;
  });
}
const ok = (cards: unknown[]) => ({ data: { ok: true, cards }, error: null });
const noLeak = () => {
  const s = JSON.stringify(useWallet.getState().cards);
  expect(s).not.toMatch(/4242|5566/);
  expect(useWallet.getState().cards).not.toEqual(SAMPLE_CARDS);
};
const reset = () => {
  useWallet.setState({ cards: [], status: "idle", busy: false, pendingId: null });
  invoke.mockReset();
};
const actions = () => invoke.mock.calls.map((c) => c[1].body.action);

describe("B-249 list failures never become 'no cards' or fake cards", () => {
  beforeEach(reset);
  const failures: [string, () => Reply | Promise<Reply>][] = [
    ["offline (FunctionsFetchError)", () => ({ data: null, error: { name: "FunctionsFetchError", message: "Failed to send a request" } })],
    ["404 function not deployed (FunctionsHttpError)", () => ({ data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: { status: 404 } } })],
    ["500", () => ({ data: null, error: { name: "FunctionsHttpError", context: { status: 500 } } })],
    ["401 expired session", () => ({ data: { ok: false, error: "unauthorized" }, error: null })],
    ["thrown network error", () => new Error("Network request failed")],
    ["rejected promise", () => Promise.reject(new Error("boom"))],
    ["data null, no error", () => ({ data: null, error: null })],
    ["data undefined", () => ({ data: undefined, error: null })],
    ["html body string", () => ({ data: "<html>502 Bad Gateway</html>", error: null })],
    ["ok:true with cards not an array", () => ({ data: { ok: true, cards: "none" }, error: null })],
    ["ok:true with a malformed card row", () => ({ data: { ok: true, cards: [visa, { id: "x" }] }, error: null })],
    ["error AND ok:true data together", () => ({ data: { ok: true, cards: [visa] }, error: { message: "x" } })],
  ];
  it.each(failures)("%s -> error state, zero cards, no sample cards", async (_n, reply) => {
    route({ list: reply });
    await useWallet.getState().hydrate();
    const s = useWallet.getState();
    expect(s.status).toBe("error");
    expect(s.cards).toEqual([]);
    noLeak();
  });

  it("Retry after a failure recovers (error -> loading -> loaded) and does not keep stale state", async () => {
    route({ list: () => new Error("offline") });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("error");
    route({ list: () => ok([visa, mc]) });
    const p = useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loading");
    expect(useWallet.getState().cards).toEqual([]);
    await p;
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().cards).toEqual([visa, mc]);
  });

  it("loaded then a failed refresh -> error with zero cards (never the old list, never samples)", async () => {
    route({ list: () => ok([visa]) });
    await useWallet.getState().hydrate();
    route({ list: () => new Error("offline") });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("error");
    expect(useWallet.getState().cards).toEqual([]);
  });

  it("[BUG-S4] a request that never answers ends in the error state with Retry (client timeout)", async () => {
    jest.useFakeTimers();
    try {
      route({ list: () => new Promise<Reply>(() => undefined) });
      void useWallet.getState().hydrate();
      await jest.advanceTimersByTimeAsync(120_000);
      expect(useWallet.getState().status).toBe("error");
    } finally {
      jest.useRealTimers();
    }
  });

  it("pins current behavior: ok:true with no cards key is treated as an empty loaded list", async () => {
    route({ list: () => ({ data: { ok: true }, error: null }) });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().cards).toEqual([]);
  });
});

describe("B-249 empty and loading states", () => {
  beforeEach(reset);
  it("an empty list is a successful load", async () => {
    route({ list: () => ok([]) });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().cards).toEqual([]);
  });
  it("loading: status loading and no cards while the request is in flight", async () => {
    let finish: (r: Reply) => void = () => undefined;
    route({ list: () => new Promise<Reply>((r) => { finish = r; }) });
    const p = useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loading");
    expect(useWallet.getState().cards).toEqual([]);
    finish(ok([visa]));
    await p;
    expect(useWallet.getState().status).toBe("loaded");
  });
  it("two overlapping loads: the older answer cannot overwrite the newer one", async () => {
    const fins: ((r: Reply) => void)[] = [];
    route({ list: () => new Promise<Reply>((r) => { fins.push(r); }) });
    const a = useWallet.getState().hydrate();
    const b = useWallet.getState().hydrate();
    fins[1]!(ok([mc]));
    await b;
    fins[0]!(ok([visa]));
    await a;
    expect(useWallet.getState().cards).toEqual([mc]);
  });
  it("overlapping loads where the newer fails and the older succeeds late stays in error", async () => {
    const fins: ((r: Reply) => void)[] = [];
    route({ list: () => new Promise<Reply>((r) => { fins.push(r); }) });
    const a = useWallet.getState().hydrate();
    const b = useWallet.getState().hydrate();
    fins[1]!(new Error("offline"));
    await b;
    fins[0]!(ok([visa]));
    await a;
    expect(useWallet.getState().status).toBe("error");
    expect(useWallet.getState().cards).toEqual([]);
  });
});

describe("B-249 Make default and Remove", () => {
  beforeEach(async () => {
    reset();
    route({ list: () => ok([visa, mc]) });
    await useWallet.getState().hydrate();
    invoke.mockClear();
  });

  const failReplies: [string, () => Reply | Promise<Reply>][] = [
    ["error object", () => ({ data: null, error: { message: "x" } })],
    ["ok:false", () => ({ data: { ok: false }, error: null })],
    ["404", () => ({ data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } })],
    ["thrown", () => new Error("offline")],
    ["data null", () => ({ data: null, error: null })],
  ];
  it.each(failReplies)("Make default failure (%s): list unchanged, no reload, result failed", async (_n, reply) => {
    route({ list: () => ok([visa, mc]), set_default: reply });
    const before = useWallet.getState().cards;
    const res = await useWallet.getState().makeDefault("pm_mc");
    expect(res).toBe("failed");
    expect(useWallet.getState().cards).toEqual(before);
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().pendingId).toBeNull();
    expect(actions()).toEqual(["set_default"]);
  });
  it.each(failReplies)("Remove failure (%s): list unchanged, no reload, result failed", async (_n, reply) => {
    route({ list: () => ok([visa, mc]), detach: reply });
    const before = useWallet.getState().cards;
    const res = await useWallet.getState().remove("pm_mc");
    expect(res).toBe("failed");
    expect(useWallet.getState().cards).toEqual(before);
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().pendingId).toBeNull();
    expect(actions()).toEqual(["detach"]);
  });

  it("no optimistic removal: while detach is in flight the card is still listed", async () => {
    let finish: (r: Reply) => void = () => undefined;
    route({ list: () => ok([visa]), detach: () => new Promise<Reply>((r) => { finish = r; }) });
    const p = useWallet.getState().remove("pm_mc");
    expect(useWallet.getState().cards.map((c) => c.id)).toEqual(["pm_visa", "pm_mc"]);
    expect(useWallet.getState().pendingId).toBe("pm_mc");
    finish({ data: { ok: true }, error: null });
    expect(await p).toBe("updated");
    expect(useWallet.getState().cards.map((c) => c.id)).toEqual(["pm_visa"]);
  });
  it("Remove success: detach is sent with the paymentMethodId, then the list is reloaded", async () => {
    route({ list: () => ok([visa]), detach: () => ({ data: { ok: true }, error: null }) });
    expect(await useWallet.getState().remove("pm_mc")).toBe("updated");
    expect(actions()).toEqual(["detach", "list"]);
    expect(invoke.mock.calls[0][1].body).toEqual({ action: "detach", paymentMethodId: "pm_mc" });
  });
  it("Make default success: set_default sent, then reload decides the default (server truth)", async () => {
    route({
      list: () => ok([{ ...visa, isDefault: false }, { ...mc, isDefault: true }]),
      set_default: () => ({ data: { ok: true }, error: null }),
    });
    expect(await useWallet.getState().makeDefault("pm_mc")).toBe("updated");
    expect(actions()).toEqual(["set_default", "list"]);
    expect(invoke.mock.calls[0][1].body).toEqual({ action: "set_default", paymentMethodId: "pm_mc" });
    expect(useWallet.getState().cards.find((c) => c.isDefault)?.id).toBe("pm_mc");
  });
  it("Stripe says ok but the reloaded list still has the card -> failed, list shows server truth", async () => {
    route({ list: () => ok([visa, mc]), detach: () => ({ data: { ok: true }, error: null }) });
    expect(await useWallet.getState().remove("pm_mc")).toBe("failed");
    expect(useWallet.getState().cards.map((c) => c.id)).toEqual(["pm_visa", "pm_mc"]);
  });
  it("action succeeds but the reload fails -> error state with no cards (never the stale list)", async () => {
    route({ list: () => new Error("offline"), detach: () => ({ data: { ok: true }, error: null }) });
    expect(await useWallet.getState().remove("pm_mc")).toBe("failed");
    expect(useWallet.getState().status).toBe("error");
    expect(useWallet.getState().cards).toEqual([]);
  });
  it("unknown card id and not-loaded states send nothing", async () => {
    route({});
    expect(await useWallet.getState().remove("pm_nope")).toBe("unavailable");
    useWallet.setState({ status: "error", cards: [] });
    expect(await useWallet.getState().remove("pm_mc")).toBe("unavailable");
    useWallet.setState({ status: "loading", cards: [visa, mc] });
    expect(await useWallet.getState().makeDefault("pm_mc")).toBe("unavailable");
    expect(invoke).not.toHaveBeenCalled();
  });

  describe("double taps", () => {
    it("remove(same) twice concurrently sends detach once", async () => {
      let finish: (r: Reply) => void = () => undefined;
      route({ list: () => ok([visa]), detach: () => new Promise<Reply>((r) => { finish = r; }) });
      const a = useWallet.getState().remove("pm_mc");
      const b = useWallet.getState().remove("pm_mc");
      finish({ data: { ok: true }, error: null });
      expect([await a, await b].sort()).toEqual(["unavailable", "updated"]);
      expect(actions().filter((x) => x === "detach")).toHaveLength(1);
    });
    it("makeDefault(same) twice sends set_default once", async () => {
      let finish: (r: Reply) => void = () => undefined;
      route({ list: () => ok([{ ...visa, isDefault: false }, { ...mc, isDefault: true }]), set_default: () => new Promise<Reply>((r) => { finish = r; }) });
      const a = useWallet.getState().makeDefault("pm_mc");
      const b = useWallet.getState().makeDefault("pm_mc");
      finish({ data: { ok: true }, error: null });
      await Promise.all([a, b]);
      expect(actions().filter((x) => x === "set_default")).toHaveLength(1);
    });
    it("remove(A) and remove(B) at once: only the first is sent", async () => {
      useWallet.setState({ cards: [visa, mc, amex] });
      let finish: (r: Reply) => void = () => undefined;
      route({ list: () => ok([visa, amex]), detach: () => new Promise<Reply>((r) => { finish = r; }) });
      const a = useWallet.getState().remove("pm_mc");
      const b = useWallet.getState().remove("pm_amex");
      finish({ data: { ok: true }, error: null });
      await Promise.all([a, b]);
      expect(actions().filter((x) => x === "detach")).toHaveLength(1);
    });
    it("remove then makeDefault (different cards) at once: one call only", async () => {
      useWallet.setState({ cards: [visa, mc, amex] });
      let finish: (r: Reply) => void = () => undefined;
      route({ list: () => ok([visa, amex]), detach: () => new Promise<Reply>((r) => { finish = r; }), set_default: () => ({ data: { ok: true }, error: null }) });
      const a = useWallet.getState().remove("pm_mc");
      const b = useWallet.getState().makeDefault("pm_amex");
      finish({ data: { ok: true }, error: null });
      await Promise.all([a, b]);
      expect(actions()).not.toContain("set_default");
    });
    it("a failed action releases the lock so the user can tap again", async () => {
      route({ list: () => ok([visa, mc]), detach: () => ({ data: { ok: false }, error: null }) });
      expect(await useWallet.getState().remove("pm_mc")).toBe("failed");
      route({ list: () => ok([visa]), detach: () => ({ data: { ok: true }, error: null }) });
      expect(await useWallet.getState().remove("pm_mc")).toBe("updated");
    });
    it("[BUG-S4] a background refresh (token refresh) during an in-flight detach does not re-open the card to a second detach", async () => {
      const fins: ((r: Reply) => void)[] = [];
      route({ list: () => ok([visa, mc]), detach: () => new Promise<Reply>((r) => { fins.push(r); }) });
      const first = useWallet.getState().remove("pm_mc");
      await useWallet.getState().hydrate(); // what TOKEN_REFRESHED does
      const second = useWallet.getState().remove("pm_mc");
      route({ list: () => ok([visa]), detach: () => new Promise<Reply>((r) => { fins.push(r); }) });
      fins.forEach((fin) => fin({ data: { ok: true }, error: null }));
      await Promise.all([first, second]);
      expect(actions().filter((x) => x === "detach")).toHaveLength(1);
    });
  });
});

describe("B-249 sign-out and account switch", () => {
  let auth: (event: string, session?: unknown) => void = () => undefined;
  beforeEach(() => {
    reset();
    onAuth.mockReset();
    onAuth.mockImplementation((cb: typeof auth) => { auth = cb; return { data: { subscription: { unsubscribe: jest.fn() } } }; });
  });

  it("[BUG-S4] SIGNED_OUT clears the previous user's cards", async () => {
    route({ list: () => ok([visa, mc]) });
    await renderHook(() => useLiveHydration());
    await new Promise((r) => setTimeout(r, 0));
    expect(useWallet.getState().cards).toHaveLength(2);
    auth("SIGNED_OUT", null);
    expect(useWallet.getState().cards).toEqual([]);
    expect(useWallet.getState().status).not.toBe("loaded");
  });

  it("[BUG-S4] a list response from the previous user that lands after sign-out cannot populate the store", async () => {
    let finish: (r: Reply) => void = () => undefined;
    route({ list: () => new Promise<Reply>((r) => { finish = r; }) });
    await renderHook(() => useLiveHydration());
    auth("SIGNED_OUT", null);
    finish(ok([visa, mc])); // user A's late answer
    await new Promise((r) => setTimeout(r, 0));
    expect(useWallet.getState().cards).toEqual([]);
    expect(useWallet.getState().status).not.toBe("loaded");
  });

  it("account switch: user B's sign-in clears A's cards immediately and shows loading", async () => {
    route({ list: () => ok([visa, mc]) });
    await renderHook(() => useLiveHydration());
    await new Promise((r) => setTimeout(r, 0));
    let finishB: (r: Reply) => void = () => undefined;
    route({ list: () => new Promise<Reply>((r) => { finishB = r; }) });
    auth("SIGNED_IN", {});
    expect(useWallet.getState().cards).toEqual([]);
    expect(useWallet.getState().status).toBe("loading");
    finishB(ok([amex]));
    await new Promise((r) => setTimeout(r, 0));
    expect(useWallet.getState().cards).toEqual([amex]);
  });

  it("account switch: A's late list answer cannot overwrite B's list", async () => {
    const fins: ((r: Reply) => void)[] = [];
    route({ list: () => new Promise<Reply>((r) => { fins.push(r); }) });
    await renderHook(() => useLiveHydration()); // A's request
    auth("SIGNED_IN", {});                // B's request
    fins[1]!(ok([amex]));
    await new Promise((r) => setTimeout(r, 0));
    fins[0]!(ok([visa, mc]));
    await new Promise((r) => setTimeout(r, 0));
    expect(useWallet.getState().cards).toEqual([amex]);
  });

  it("[BUG-S4] TOKEN_REFRESHED while the list is on screen does not blank the list to a spinner", async () => {
    route({ list: () => ok([visa, mc]) });
    await renderHook(() => useLiveHydration());
    await new Promise((r) => setTimeout(r, 0));
    let fin: (r: Reply) => void = () => undefined;
    route({ list: () => new Promise<Reply>((r) => { fin = r; }) });
    auth("TOKEN_REFRESHED", {});
    expect(useWallet.getState().cards.length).toBeGreaterThan(0);
    fin(ok([visa, mc]));
  });
});
