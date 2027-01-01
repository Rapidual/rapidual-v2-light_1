/**
 * B-211 PR #24 real-client integration (QA throwaway, consumer). Real @supabase/supabase-js client with injected storage
 * and fetch, the PR's real useAuthBootstrap and cached-session code, REAL timers (up to ~1 min per case).
 * Run one case: B211_ISOLATED=1 pnpm --filter @rapidual/consumer exec jest __tests__/b211-real-client.test.tsx -t "RC-1 "
 */
import { act, renderHook } from "@testing-library/react-native";

const g = globalThis as any;
g.__b211Store ??= new Map<string, string>();
g.__b211Fetch = () => new Promise(() => {});

jest.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => ((globalThis as any).__b211Store.has(k) ? (globalThis as any).__b211Store.get(k) : null),
  setItemAsync: async (k: string, v: string) => { (globalThis as any).__b211Store.set(k, v); },
  deleteItemAsync: async (k: string) => { (globalThis as any).__b211Store.delete(k); },
}));
jest.mock("@/feedback/FeedbackHost", () => ({ FeedbackHost: () => null }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/env", () => ({ env: { supabaseUrl: "https://probe.supabase.co", supabaseAnonKey: "anon", mapboxToken: "", stripeKey: "" } }));

jest.mock("@/lib/supabase", () => {
  const { createClient } = require("@supabase/supabase-js");
  const st = () => ((globalThis as any).__b211Store ??= new Map<string, string>()) as Map<string, string>;
  const storage = {
    getItem: async (k: string) => (st().has(k) ? (st().get(k) as string) : null),
    setItem: async (k: string, v: string) => { st().set(k, v); },
    removeItem: async (k: string) => { st().delete(k); },
  };
  return { supabase: createClient("https://probe.supabase.co", "anon", {
    auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    global: { fetch: (u: string, i: any) => (globalThis as any).__b211Fetch(u, i) },
  }) };
});

import { useAuthBootstrap } from "@/lib/authBootstrap";
import { useSession } from "@/store/session";
import { supabase } from "@/lib/supabase";

jest.setTimeout(120_000);
const store: Map<string, string> = g.__b211Store;
const setFetch = (f: (url: string, init?: any) => Promise<Response>) => { g.__b211Fetch = f; };
const KEY = "sb-probe-auth-token";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (exp: number) => [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: "u1", exp, aud: "authenticated", role: "authenticated" }), "sig"].join(".");
const user = { id: "u1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
function seedExpired() {
  const now = Math.floor(Date.now() / 1000);
  store.set(KEY, JSON.stringify({ access_token: jwt(now - 86400), refresh_token: "stale", token_type: "bearer", expires_in: 3600, expires_at: now - 86400, user }));
}
const okRefresh = () => new Response(JSON.stringify({ access_token: jwt(Math.floor(Date.now() / 1000) + 3600), token_type: "bearer", expires_in: 3600, refresh_token: "fresh", user }), { status: 200, headers: { "content-type": "application/json" } });
const invalid = () => new Response(JSON.stringify({ code: "refresh_token_not_found", message: "Invalid Refresh Token: Refresh Token Not Found" }), { status: 400, headers: { "content-type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let hook: any;
let lastOffline = false;
const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => unhandled.push(e);
const snap = () => { const s = useSession.getState(); return { init: s.initializing, session: s.session ? "session(" + (s.session.refresh_token ?? "?") + ")" : null, offline: lastOffline }; };
beforeEach(() => { store.clear(); unhandled.length = 0; process.on("unhandledRejection", onUnhandled); useSession.setState({ session: null, user: null, initializing: true } as any); });
afterEach(async () => { try { hook?.unmount?.(); } catch {} process.off("unhandledRejection", onUnhandled); await supabase.auth.stopAutoRefresh(); });

async function waitFor(cond: () => boolean, ms: number) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await act(async () => { await sleep(100); }); } return cond(); }
function launch() { lastOffline = false;
  hook = renderHook(() => { const r = useAuthBootstrap(); lastOffline = r.offline; return r; }); }

describe("PR24 real supabase-js client (consumer)", () => {
  test("RC-1 expired session, refresh hangs 8s then server says invalid token (revoked)", async () => {
    seedExpired();
    let release: (r: Response) => void = () => {};
    setFetch(() => new Promise<Response>((r) => { release = r; }));
    launch();
    await act(async () => { await sleep(5600); });
    const at5 = snap();
    console.log("RC-1 t=5.6s", JSON.stringify(at5));
    expect(at5.init).toBe(false);
    await act(async () => { release(invalid()); await sleep(1500); });
    const after = snap();
    console.log("RC-1 after revoke", JSON.stringify(after));
    expect(after.session).toBeNull();
    expect(after.offline).toBe(false);
  });

  test("RC-2 expired session, network down 8s then back (fetch rejects, then 200)", async () => {
    seedExpired();
    const t0 = Date.now();
    setFetch(async () => { if (Date.now() - t0 < 8000) throw new TypeError("Network request failed"); return okRefresh(); });
    launch();
    await act(async () => { await sleep(5600); });
    const at5 = snap();
    console.log("RC-2 t=5.6s", JSON.stringify(at5));
    expect(at5.init).toBe(false);
    const ok = await waitFor(() => useSession.getState().session?.refresh_token === "fresh" && !lastOffline, 40000);
    console.log("RC-2 recovered:", ok, JSON.stringify(snap()), "elapsed ms", Date.now() - t0);
    expect(ok).toBe(true);
  });

  test("RC-3 expired session, refresh hangs 8s then succeeds (late session)", async () => {
    seedExpired();
    setFetch(() => new Promise<Response>((r) => setTimeout(() => r(okRefresh()), 8000)));
    launch();
    await act(async () => { await sleep(5600); });
    console.log("RC-3 t=5.6s", JSON.stringify(snap()));
    expect(useSession.getState().initializing).toBe(false);
    const ok = await waitFor(() => useSession.getState().session?.refresh_token === "fresh" && !lastOffline, 8000);
    console.log("RC-3 late:", ok, JSON.stringify(snap()));
    expect(ok).toBe(true);
  });

  test("RC-4 expired session, offline the whole run: observe banner and session at 30s", async () => {
    seedExpired();
    setFetch(async () => { throw new TypeError("Network request failed"); });
    const tEv = Date.now();
    const evSub = supabase.auth.onAuthStateChange((ev, ss) => { console.log("EVENT", ev, ss ? "session" : "null", Date.now() - tEv, "ms"); });
    launch();
    await act(async () => { await sleep(5600); });
    const at5 = snap();
    await act(async () => { await sleep(25000); });
    const at30 = snap();
    evSub.data.subscription.unsubscribe();
    console.log("RC-4 stored session still in storage:", store.has(KEY));
    console.log("RC-4 t=5.6s", JSON.stringify(at5), "t=30.6s", JSON.stringify(at30));
    expect(at5.init).toBe(false);
    expect(at30.session).not.toBeNull();
    expect(at30.offline).toBe(true);
    expect(unhandled).toEqual([]);
  });

  test("RC-5 no stored session, network down: Login immediately, no stuck banner", async () => {
    setFetch(async () => { throw new TypeError("Network request failed"); });
    launch();
    await act(async () => { await sleep(1000); });
    const s = snap();
    console.log("RC-5 t=1s", JSON.stringify(s));
    expect(s.init).toBe(false);
    expect(s.session).toBeNull();
    expect(s.offline).toBe(false);
  });

  test("RC-6 expired session, server says invalid token immediately", async () => {
    seedExpired();
    setFetch(async () => invalid());
    launch();
    await act(async () => { await sleep(1500); });
    const s = snap();
    console.log("RC-6 t=1.5s", JSON.stringify(s), "stored:", store.has(KEY));
    expect(s.init).toBe(false);
    expect(s.session).toBeNull();
    expect(s.offline).toBe(false);
    expect(store.has(KEY)).toBe(false);
  });
});
