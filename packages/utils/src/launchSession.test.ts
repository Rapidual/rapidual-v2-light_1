import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isInvalidRefreshToken,
  loadLaunchSession,
  parseStoredAuthSession,
  supabaseAuthStorageKey,
  withTimeout,
} from "./launchSession.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("withTimeout", () => {
  it("resolves when the promise settles first", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 5_000)).resolves.toBe("ok");
  });

  it("rejects when the promise rejects", async () => {
    await expect(withTimeout(Promise.reject(new Error("secure")), 5_000)).rejects.toThrow("secure");
  });

  it("rejects when the promise hangs past the deadline", async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise(() => undefined), 5_000);
    const assertion = expect(pending).rejects.toThrow("timeout");
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
  });
});

describe("loadLaunchSession", () => {
  it("returns the live session without waiting out the timeout", async () => {
    const session = await loadLaunchSession(
      async () => ({ data: { session: { id: "live" } } }),
      async () => ({ id: "cached" }),
      5_000,
    );
    expect(session).toEqual({ id: "live" });
  });

  it("returns the cached session when getSession rejects", async () => {
    const session = await loadLaunchSession(
      () => Promise.reject(new Error("secure store")),
      async () => ({ id: "cached" }),
      5_000,
    );
    expect(session).toEqual({ id: "cached" });
  });

  it("returns the cached session when getSession hangs", async () => {
    vi.useFakeTimers();
    const pending = loadLaunchSession(
      () => new Promise(() => undefined),
      async () => ({ id: "cached" }),
      5_000,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toEqual({ id: "cached" });
  });

  it("returns null when getSession and the cache both fail", async () => {
    const session = await loadLaunchSession(
      () => Promise.reject(new Error("secure store")),
      () => Promise.reject(new Error("SecureStore")),
      5_000,
    );
    expect(session).toBeNull();
  });

  it("returns null when both reads hang", async () => {
    vi.useFakeTimers();
    const pending = loadLaunchSession(
      () => new Promise(() => undefined),
      () => new Promise(() => undefined),
      5_000,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toBeNull();
  });
});

describe("isInvalidRefreshToken", () => {
  it("matches the auth-js refresh errors and ignores network failures", () => {
    const rejected = new Error("Invalid Refresh Token: Refresh Token Not Found") as Error & { code?: string };
    rejected.name = "AuthApiError";
    rejected.code = "refresh_token_not_found";
    expect(isInvalidRefreshToken(rejected)).toBe(true);
    expect(isInvalidRefreshToken({ code: "invalid_refresh_token", message: "nope" })).toBe(true);
    expect(isInvalidRefreshToken(new TypeError("Network request failed"))).toBe(false);
    expect(isInvalidRefreshToken(null)).toBe(false);
  });
});

describe("supabase auth storage", () => {
  it("uses the project ref as the storage key", () => {
    expect(supabaseAuthStorageKey("https://abcd.supabase.co")).toBe("sb-abcd-auth-token");
    expect(supabaseAuthStorageKey("http://127.0.0.1:54321")).toBe("sb-127-auth-token");
    expect(supabaseAuthStorageKey("")).toBe("");
    expect(supabaseAuthStorageKey("not a url")).toBe("");
  });

  it("parses a stored session and ignores junk", () => {
    const raw = JSON.stringify({
      access_token: "access",
      refresh_token: "refresh",
      user: { id: "user-1" },
    });
    expect(parseStoredAuthSession(raw)?.user.id).toBe("user-1");
    expect(parseStoredAuthSession(null)).toBeNull();
    expect(parseStoredAuthSession("not-json")).toBeNull();
    expect(parseStoredAuthSession(JSON.stringify({ access_token: "x" }))).toBeNull();
  });
});
