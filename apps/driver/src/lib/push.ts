import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as SecureStore from "expo-secure-store";
import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import {
  DRIVER_PUSH_ROUTES,
  normalizePermission,
  pushAlertsAllowed,
  notificationResponseId,
  readNotificationUrl,
  resolveNotificationUrl,
  runPushSync,
  shouldRefreshPush,
  unregisterPushToken,
  type PushPlatform,
  type PushSyncMode,
  type PushSyncResult,
} from "@rapidual/utils";
import { supabaseConfigured } from "@/data/ops";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

const TOKEN_KEY = "rapidual.driver.pushToken";
const RESPONSE_KEY = "rapidual.driver.notificationResponse";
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

async function currentUserId(): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

async function savePushToken(token: string, platform: "ios" | "android"): Promise<void> {
  const uid = await currentUserId();
  if (!uid) return;
  const { error } = await supabase.rpc("register_push_token", {
    p_token: token,
    p_platform: platform,
    p_app: "driver",
  });
  if (error) throw error;
}

async function removePushToken(token: string): Promise<void> {
  const uid = await currentUserId();
  if (!uid || token.length === 0) return;
  const { error } = await supabase.rpc("unregister_push_token", { p_token: token });
  if (error) throw error;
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
  if (Platform.OS === "android") {
    void notifications.setNotificationChannelAsync("default", {
      name: "Route",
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
    const token = await notifications.getExpoPushTokenAsync({ projectId });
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
    // Sign-out still continues.
  }
  await writeStoredToken(null);
}

function subscribePushTokenChanges(): () => void {
  const notifications = loadNotifications();
  if (!notifications) return () => undefined;
  const sub = notifications.addPushTokenListener(() => {
    void syncPushRegistration("refresh").catch(() => undefined);
  });
  return () => sub.remove();
}

function openPath(router: { push: (href: Href) => void }, path: string): void {
  router.push(path as Href);
}

/** Registers after a real sign-in. Demo mode has no user row, so it does not prompt. */
export function usePushRegistration(): void {
  const userId = useSession((s) => (s.demo ? null : (s.session?.user.id ?? null)));
  const router = useRouter();
  const ready = useRef(false);
  const pending = useRef<string | null>(null);
  const handled = useRef(new Set<string>());
  useEffect(() => {
    ready.current = userId != null;
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void syncPushRegistration("sign_in").catch(() => undefined);
    const stopTokens = subscribePushTokenChanges();
    const app = AppState.addEventListener("change", (next) => {
      if (next === "active") void syncPushRegistration("refresh").catch(() => undefined);
    });
    const { data } = supabase.auth.onAuthStateChange((event) => {
      const action = shouldRefreshPush(event);
      if (action === "sign_in" || action === "refresh") void syncPushRegistration(action).catch(() => undefined);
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
      const path = resolveNotificationUrl(readNotificationUrl(response), DRIVER_PUSH_ROUTES);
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
