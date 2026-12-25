/** QA: web payment path + booking/checkout consumers of listSavedCards (PR #58 a05ee27). */
import { supabase } from "@/lib/supabase";

const invoke = supabase.functions.invoke as unknown as jest.Mock;
const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };
const mc = { id: "pm_mc", brand: "Mastercard", last4: "0005", exp: "11/28", isDefault: false };

describe("web payment path (payments.web.ts)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const web = require("../src/lib/payments.web");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const native = require("../src/lib/payments");
  beforeEach(() => invoke.mockReset());

  it("web and native share the exact same listSavedCards", () => {
    expect(web.listSavedCards).toBe(native.listSavedCards);
  });
  it.each([
    ["offline", { data: null, error: { name: "FunctionsFetchError" } }],
    ["404", { data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } }],
    ["ok:false", { data: { ok: false }, error: null }],
  ])("web list %s -> {ok:false}, never a card list", async (_n, reply) => {
    invoke.mockResolvedValue(reply);
    expect(await web.listSavedCards()).toEqual({ ok: false });
  });
  it("web list thrown -> {ok:false}", async () => {
    invoke.mockRejectedValue(new Error("x"));
    expect(await web.listSavedCards()).toEqual({ ok: false });
  });
  it("web list success and empty", async () => {
    invoke.mockResolvedValue({ data: { ok: true, cards: [visa, mc] }, error: null });
    expect(await web.listSavedCards()).toEqual({ ok: true, cards: [visa, mc] });
    invoke.mockResolvedValue({ data: { ok: true, cards: [] }, error: null });
    expect(await web.listSavedCards()).toEqual({ ok: true, cards: [] });
  });
  it.each([
    ["error", { data: null, error: { message: "x" } }],
    ["ok:false", { data: { ok: false }, error: null }],
    ["data null", { data: null, error: null }],
  ])("web detach/set_default %s -> false", async (_n, reply) => {
    invoke.mockResolvedValue(reply);
    expect(await web.detachCard("pm_mc")).toBe(false);
    expect(await web.setDefaultCard("pm_mc")).toBe(false);
  });
  it("web detach/set_default send the Stripe actions with the id and return true only on ok:true", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    expect(await web.detachCard("pm_mc")).toBe(true);
    expect(await web.setDefaultCard("pm_mc")).toBe(true);
    expect(invoke.mock.calls[0]).toEqual(["stripe-payment-methods", { body: { action: "detach", paymentMethodId: "pm_mc" } }]);
    expect(invoke.mock.calls[1]).toEqual(["stripe-payment-methods", { body: { action: "set_default", paymentMethodId: "pm_mc" } }]);
  });
  it("web detach/set_default thrown -> false", async () => {
    invoke.mockRejectedValue(new Error("x"));
    expect(await web.detachCard("a")).toBe(false);
    expect(await web.setDefaultCard("a")).toBe(false);
  });
  it("web add card never pretends success", async () => {
    const res = await web.presentAddCard();
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Adding a card needs the Rapidual app.");
  });
  it("web and native export the same API surface for cards (no drift)", () => {
    for (const k of ["listSavedCards", "detachCard", "setDefaultCard", "presentAddCard"]) {
      expect(typeof web[k]).toBe("function");
      expect(typeof native[k]).toBe("function");
    }
  });
});

describe("fixture is not reachable from release code", () => {
  it("nothing outside tests imports test-fixtures", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs") as typeof import("fs");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path") as typeof import("path");
    const root = path.resolve(__dirname, "..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", "__tests__", "test-fixtures", ".expo"].includes(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?|jsx?)$/.test(e.name) && /test-fixtures|sample-cards|SAMPLE_CARDS/.test(fs.readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
