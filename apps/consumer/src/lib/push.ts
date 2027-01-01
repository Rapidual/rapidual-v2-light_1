import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as SecureStore from "expo-secure-store";
import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import {
  normalizePermission,
  pushAlertsAllowed,
  notificationResponseId,
  readNotificationUrl,
  resolveNotificationUrl,
  runPushSync,
  shouldRefreshPush,
  unregisterPushToken,
  withTimeout,
  type PushPermission,
  type PushPlatform,
  type PushSyncMode,
  type PushSyncResult,
} from "@rapidual/utils";
import { PUSH_BUTTONS } from "@rapidual/shared";
import { removePushToken, savePushToken } from "@/data/repo";
import { currentUserId } from "@/lib/live";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

const TOKEN_KEY = "rapidual.pushToken";
const RESPONSE_KEY = "rapidual.notificationResponse";
const TOKEN_MS = 15_000;
const PREF_KEY = "rapidual.pushEnabled";
const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

type NotificationsModule = typeof import("expo-notifications");

let activeToken: string | null = null;
let configured = false;
let chain: Promise<unknown> = Promise.resolve();
let alertsEnabled: boolean | null = null;

async function alertsAllowed(): Promise<boolean> {
  if (alertsEnabled != null) return alertsEnabled;
  let stored: string | null = null;
  if (Platform.OS !== "web") {
    try {
      stored = await SecureStore.getItemAsync(PREF_KEY);
    } catch {
      stored = null;
    }
  }
  alertsEnabled = pushAlertsAllowed(stored);
  return alertsEnabled;
}

async function setAlertsAllowed(enabled: boolean): Promise<void> {
  alertsEnabled = enabled;
  if (Platform.OS === "web") return;
  try {
    await SecureStore.setItemAsync(PREF_KEY, enabled ? "1" : "0");
  } catch {
    // The in-memory flag still blocks a foreground refresh.
  }
}

function loadNotifications(): NotificationsModule | null {
  if (isExpoGo) return null;
  try {
    return require("expo-notifications") as NotificationsModule;
  } catch {
    return null;
  }
}

function platformOf(os: string): PushPlatform {
  if (os === "ios" || os === "android") return os;
  return "web";
}

function configure(notifications: NotificationsModule): void {
  if (configured) return;
  configured = true;
  notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  for (const [name, buttons] of Object.entries(PUSH_BUTTONS)) {
    void notifications.setNotificationCategoryAsync(name, buttons.map((b) => ({ identifier: b.id, buttonTitle: b.title, options: { opensAppToForeground: true } }))).catch(() => undefined);
  }
  if (Platform.OS === "android") {
    void notifications.setNotificationChannelAsync("default", {
      name: "Orders",
      importance: notifications.AndroidImportance.DEFAULT,
    });
  }
}

async function readStoredToken(): Promise<string | null> {
  if (activeToken) return activeToken;
  if (Platform.OS === "web") return null;
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function writeStoredToken(token: string | null): Promise<void> {
  activeToken = token;
  if (Platform.OS === "web") return;
  try {
    if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // The in-memory token still covers this session.
  }
}

async function readExpoToken(notifications: NotificationsModule): Promise<string | null> {
  try {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (typeof projectId !== "string" || projectId.length === 0) return null;
    // With no signal, Apple never answers. Everything else about push waits in line behind this.
    const token = await withTimeout(notifications.getExpoPushTokenAsync({ projectId }), TOKEN_MS);
    return token.data || null;
  } catch {
    // Missing APNs/FCM credentials, or a simulator. Registration stays a no-op.
    return null;
  }
}

async function performSync(mode: PushSyncMode): Promise<PushSyncResult> {
  if (!(await alertsAllowed())) return { ok: false, reason: "opted_out" };
  const signedIn = (await currentUserId()) != null;
  const platform = platformOf(Platform.OS);
  const notifications = loadNotifications();
  if (!notifications || platform === "web") {
    return runPushSync(
      {
        signedIn,
        isExpoGo: isExpoGo || !notifications,
        platform,
        getPermission: async () => "undetermined",
        requestPermission: async () => "denied",
        getToken: async () => null,
        saveToken: async () => undefined,
      },
      mode,
    );
  }

  configure(notifications);
  return runPushSync(
    {
      signedIn,
      isExpoGo: false,
      platform,
      getPermission: async () => normalizePermission((await notifications.getPermissionsAsync()).status),
      requestPermission: async () => normalizePermission((await notifications.requestPermissionsAsync()).status),
      saveToken: async (token, os) => {
        await savePushToken(token, os);
        await writeStoredToken(token);
      },
      getToken: () => readExpoToken(notifications),
    },
    mode,
  );
}

/** Serializes sign-in and refresh so the permission dialog is shown at most once. */
export function syncPushRegistration(mode: PushSyncMode): Promise<PushSyncResult> {
  const run = chain.then(() => performSync(mode));
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function unregisterCurrentPushToken(): Promise<void> {
  const token = await readStoredToken();
  try {
    await unregisterPushToken(token, removePushToken);
  } catch {
    // Sign-out still continues. The next sign-in overwrites this device token.
  }
  await writeStoredToken(null);
}

export function subscribePushTokenChanges(): () => void {
  const notifications = loadNotifications();
  if (!notifications) return () => undefined;
  const sub = notifications.addPushTokenListener(() => {
    void syncPushRegistration("refresh").catch(() => undefined);
  });
  return () => sub.remove();
}

export type PushStatus =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "permission"; permission: PushPermission; registered: boolean; error: string | null };

export async function readPushStatus(): Promise<PushStatus> {
  const notifications = loadNotifications();
  if (!notifications || Platform.OS === "web") return { kind: "unavailable" };
  try {
    const permission = normalizePermission((await notifications.getPermissionsAsync()).status);
    const allowed = await alertsAllowed();
    if (permission === "granted" && allowed) await syncPushRegistration("refresh");
    const registered = allowed && permission === "granted" && (await readStoredToken()) != null;
    return { kind: "permission", permission, registered, error: null };
  } catch {
    return { kind: "unavailable" };
  }
}

/** Asks only when the member turns notifications on. A missing APNs key does not surface as an error. */
export async function enablePushFromUser(): Promise<PushSyncResult> {
  await setAlertsAllowed(true);
  return syncPushRegistration("sign_in");
}

export async function disablePushFromUser(): Promise<void> {
  await setAlertsAllowed(false);
  await unregisterCurrentPushToken();
}

function openPath(router: { push: (href: Href) => void }, path: string): void {
  router.push(path as Href);
}

/**
 * Opens data.url from a tap, including the notification that cold-started the app.
 * Waits until a session exists so the auth guard does not throw the path away.
 */
export function usePushRegistration(): void {
  const userId = useSession((s) => s.session?.user.id ?? null);
  const router = useRouter();
  const ready = useRef(false);
  const pending = useRef<string | null>(null);
  const handled = useRef(new Set<string>());
  useEffect(() => {
    ready.current = userId != null;
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    // Never asks. That waits for a moment it's worth something (PushAsk), or the switch in Notifications.
    void syncPushRegistration("refresh").catch(() => undefined);
    const stopTokens = subscribePushTokenChanges();
    const app = AppState.addEventListener("change", (next) => {
      if (next === "active") void syncPushRegistration("refresh").catch(() => undefined);
    });
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (shouldRefreshPush(event)) void syncPushRegistration("refresh").catch(() => undefined);
    });
    return () => {
      stopTokens();
      app.remove();
      data.subscription.unsubscribe();
    };
  }, [userId]);

  useEffect(() => {
    const notifications = loadNotifications();
    if (!notifications) return;
    let cancelled = false;

    const accept = async (response: unknown) => {
      const path = resolveNotificationUrl(readNotificationUrl(response));
      if (!path) return;
      const id = notificationResponseId(response);
      const key = id ?? path;
      if (handled.current.has(key)) return;
      handled.current.add(key);
      if (id && Platform.OS !== "web") {
        try {
          if ((await SecureStore.getItemAsync(RESPONSE_KEY)) === id) return;
        } catch {
          // Open the path. A later cold start may show it once more.
        }
      }
      if (cancelled) return;
      if (ready.current) openPath(router, path);
      else pending.current = path;
      if (id && Platform.OS !== "web") {
        try {
          await SecureStore.setItemAsync(RESPONSE_KEY, id);
        } catch {
          // The in-memory set still dedupes this process.
        }
      }
    };

    void notifications.getLastNotificationResponseAsync().then((response) => {
      if (!cancelled && response) void accept(response);
    });
    const sub = notifications.addNotificationResponseReceivedListener((response) => {
      void accept(response);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [router]);

  useEffect(() => {
    if (!userId || !pending.current) return;
    const path = pending.current;
    pending.current = null;
    openPath(router, path);
  }, [userId, router]);
}
