import { describe, expect, it, vi } from "vitest";
import {
  normalizePermission,
  planPushSync,
  runPushSync,
  shouldRefreshPush,
  unregisterPushToken,
  pushAlertsAllowed,
  type PushDeps,
} from "./push";

function deps(overrides: Partial<PushDeps> = {}): PushDeps {
  return {
    signedIn: true,
    isExpoGo: false,
    platform: "ios",
    getPermission: async () => "granted",
    requestPermission: async () => "granted",
    getToken: async () => "ExponentPushToken[device]",
    saveToken: async () => undefined,
    ...overrides,
  };
}

describe("normalizePermission", () => {
  it("treats provisional as granted and everything else unknown as undetermined", () => {
    expect(normalizePermission("granted")).toBe("granted");
    expect(normalizePermission("provisional")).toBe("granted");
    expect(normalizePermission("denied")).toBe("denied");
    expect(normalizePermission("undetermined")).toBe("undetermined");
    expect(normalizePermission("")).toBe("undetermined");
  });
});

describe("planPushSync", () => {
  const base = {
    signedIn: true,
    isExpoGo: false,
    platform: "ios" as const,
    permission: "undetermined" as const,
    mode: "sign_in" as const,
  };

  it("does not prompt before sign-in, in Expo Go, or on the web", () => {
    expect(planPushSync({ ...base, signedIn: false })).toEqual({ type: "skip", reason: "signed_out" });
    expect(planPushSync({ ...base, isExpoGo: true })).toEqual({ type: "skip", reason: "expo_go" });
    expect(planPushSync({ ...base, platform: "web" })).toEqual({ type: "skip", reason: "web" });
  });

  it("prompts once at sign-in when the OS has not been asked", () => {
    expect(planPushSync(base)).toEqual({ type: "prompt" });
  });

  it("does not prompt again on refresh or after a denial", () => {
    expect(planPushSync({ ...base, mode: "refresh" })).toEqual({ type: "skip", reason: "undetermined" });
    expect(planPushSync({ ...base, permission: "denied" })).toEqual({ type: "skip", reason: "denied" });
    expect(planPushSync({ ...base, permission: "denied", mode: "refresh" })).toEqual({
      type: "skip",
      reason: "denied",
    });
  });

  it("registers without prompting when permission is already granted", () => {
    expect(planPushSync({ ...base, permission: "granted", mode: "refresh" })).toEqual({ type: "register" });
  });
});

describe("pushAlertsAllowed", () => {
  it("stays off after the member disables push, including on the next foreground", () => {
    expect(pushAlertsAllowed("0")).toBe(false);
    expect(pushAlertsAllowed("1")).toBe(true);
    expect(pushAlertsAllowed(null)).toBe(true);
    expect(pushAlertsAllowed(undefined)).toBe(true);
  });
});

describe("shouldRefreshPush", () => {
  it("registers on sign-in and refreshes the token when the session refreshes", () => {
    expect(shouldRefreshPush("SIGNED_IN")).toBe("sign_in");
    expect(shouldRefreshPush("TOKEN_REFRESHED")).toBe("refresh");
    expect(shouldRefreshPush("SIGNED_OUT")).toBe("ignore");
    expect(shouldRefreshPush("INITIAL_SESSION")).toBe("ignore");
  });
});

describe("runPushSync", () => {
  it("asks, then saves the token when the member allows notifications", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const saveToken = vi.fn(async () => undefined);
    const result = await runPushSync(
      deps({
        getPermission: async () => "undetermined",
        requestPermission,
        saveToken,
      }),
      "sign_in",
    );
    expect(result).toEqual({ ok: true, token: "ExponentPushToken[device]" });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(saveToken).toHaveBeenCalledWith("ExponentPushToken[device]", "ios");
  });

  it("does not save a token when permission is denied", async () => {
    const requestPermission = vi.fn(async () => "denied" as const);
    const saveToken = vi.fn(async () => undefined);
    const result = await runPushSync(
      deps({ getPermission: async () => "undetermined", requestPermission, saveToken }),
      "sign_in",
    );
    expect(result).toEqual({ ok: false, reason: "denied" });
    expect(saveToken).not.toHaveBeenCalled();
  });

  it("does not show the dialog on refresh when permission is still undetermined", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const result = await runPushSync(
      deps({ getPermission: async () => "undetermined", requestPermission }),
      "refresh",
    );
    expect(result).toEqual({ ok: false, reason: "undetermined" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("skips the dialog when already granted and reports a failed save", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const failed = await runPushSync(
      deps({
        requestPermission,
        saveToken: async () => {
          throw new Error("row level security");
        },
      }),
      "refresh",
    );
    expect(failed).toEqual({ ok: false, reason: "save_failed" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("treats a missing token or a thrown permission read as a soft failure", async () => {
    expect(await runPushSync(deps({ getToken: async () => null }), "sign_in")).toEqual({
      ok: false,
      reason: "no_token",
    });
    expect(await runPushSync(deps({ getToken: async () => { throw new Error("apns"); } }), "sign_in")).toEqual({
      ok: false,
      reason: "no_token",
    });
    expect(
      await runPushSync(deps({ getPermission: async () => { throw new Error("unavailable"); } }), "sign_in"),
    ).toEqual({ ok: false, reason: "denied" });
  });

  it("does nothing when signed out", async () => {
    const getPermission = vi.fn(async () => "granted" as const);
    const result = await runPushSync(deps({ signedIn: false, getPermission }), "sign_in");
    expect(result).toEqual({ ok: false, reason: "signed_out" });
    expect(getPermission).toHaveBeenCalledOnce();
  });
});

describe("unregisterPushToken", () => {
  it("removes the saved device token and ignores a missing one", async () => {
    const remove = vi.fn(async () => undefined);
    await unregisterPushToken("ExponentPushToken[device]", remove);
    await unregisterPushToken(null, remove);
    await unregisterPushToken("", remove);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("ExponentPushToken[device]");
  });
});
