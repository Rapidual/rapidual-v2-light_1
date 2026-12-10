/**
 * When to ask for notification permission and when to save or drop a device token.
 * The apps supply Expo and Supabase; this module stays free of both.
 */

export type PushPermission = "undetermined" | "granted" | "denied";
export type PushPlatform = "ios" | "android" | "web";
export type PushSyncMode = "sign_in" | "refresh";

export type PushSkipReason = "signed_out" | "expo_go" | "web" | "denied" | "undetermined" | "opted_out";

export type PushPlan =
  | { type: "skip"; reason: PushSkipReason }
  | { type: "prompt" }
  | { type: "register" };

export type PushSyncResult =
  | { ok: true; token: string }
  | { ok: false; reason: PushSkipReason | "no_token" | "save_failed" };

export interface PushDeps {
  signedIn: boolean;
  isExpoGo: boolean;
  platform: PushPlatform;
  getPermission: () => Promise<PushPermission>;
  requestPermission: () => Promise<PushPermission>;
  getToken: () => Promise<string | null>;
  saveToken: (token: string, platform: "ios" | "android") => Promise<void>;
}

/** Maps an OS permission string. Provisional iOS delivery counts as granted. */
export function normalizePermission(status: string): PushPermission {
  if (status === "granted" || status === "provisional") return "granted";
  if (status === "denied") return "denied";
  return "undetermined";
}

/**
 * Prompt only after sign-in, and only when the OS has never been asked.
 * Refresh and a denied answer never show the dialog again.
 */
export function planPushSync(input: {
  signedIn: boolean;
  isExpoGo: boolean;
  platform: PushPlatform;
  permission: PushPermission;
  mode: PushSyncMode;
}): PushPlan {
  if (!input.signedIn) return { type: "skip", reason: "signed_out" };
  if (input.isExpoGo) return { type: "skip", reason: "expo_go" };
  if (input.platform === "web") return { type: "skip", reason: "web" };
  if (input.permission === "denied") return { type: "skip", reason: "denied" };
  if (input.permission === "granted") return { type: "register" };
  if (input.mode === "refresh") return { type: "skip", reason: "undetermined" };
  return { type: "prompt" };
}

/** `0` is the in-app off switch. Foreground and sign-in must not turn push back on. */
export function pushAlertsAllowed(stored: string | null | undefined): boolean {
  return stored !== "0";
}

/** Auth events that should register or refresh a token. Sign-out is handled by the caller. */
export function shouldRefreshPush(event: string): PushSyncMode | "ignore" {
  if (event === "SIGNED_IN") return "sign_in";
  if (event === "TOKEN_REFRESHED") return "refresh";
  return "ignore";
}

export async function runPushSync(deps: PushDeps, mode: PushSyncMode): Promise<PushSyncResult> {
  let permission: PushPermission;
  try {
    permission = await deps.getPermission();
  } catch {
    return { ok: false, reason: "denied" };
  }

  let plan = planPushSync({ ...deps, permission, mode });
  if (plan.type === "prompt") {
    try {
      permission = await deps.requestPermission();
    } catch {
      return { ok: false, reason: "denied" };
    }
    plan = planPushSync({ ...deps, permission, mode: "refresh" });
  }

  if (plan.type !== "register") {
    return { ok: false, reason: plan.type === "prompt" ? "denied" : plan.reason };
  }
  if (deps.platform !== "ios" && deps.platform !== "android") return { ok: false, reason: "web" };

  let token: string | null;
  try {
    token = await deps.getToken();
  } catch {
    token = null;
  }
  if (!token) return { ok: false, reason: "no_token" };

  try {
    await deps.saveToken(token, deps.platform);
  } catch {
    return { ok: false, reason: "save_failed" };
  }
  return { ok: true, token };
}

/** Drops the device row. A missing token is a no-op so sign-out still proceeds. */
export async function unregisterPushToken(
  token: string | null,
  remove: (token: string) => Promise<void>,
): Promise<void> {
  if (!token) return;
  await remove(token);
}
