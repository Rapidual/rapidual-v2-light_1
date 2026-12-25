import "react-native-url-polyfill/auto";
import { Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AUTH_BOOTSTRAP_TIMEOUT_MS, withTimeout } from "@rapidual/utils";
import { env } from "./env";
import { steadyFetch } from "./steadyFetch";

/**
 * Native: store the session in the device keychain/keystore via SecureStore.
 * Web: SecureStore is unavailable, fall back to AsyncStorage (localStorage).
 */
const SecureStoreAdapter = {
  getItem: (key: string) => withTimeout(SecureStore.getItemAsync(key), AUTH_BOOTSTRAP_TIMEOUT_MS),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

/** SSR (Expo web static render) has no window/localStorage — use a no-op until hydration. */
const ssrSafeStorage = {
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
};

const storage =
  Platform.OS === "web"
    ? typeof window !== "undefined"
      ? AsyncStorage
      : ssrSafeStorage
    : SecureStoreAdapter;

export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
  global: { fetch: steadyFetch },
  auth: {
    storage,
    flowType: "pkce", // mobile OAuth (Google) returns a code we exchange for a session
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
  },
});

// The library asks again for a dropped read three more times, waiting up to 7 seconds. steadyFetch already does that, so
// together it was 12 tries and 14 seconds before a screen could say anything. It has no setting for it.
(supabase as unknown as { rest: { retry?: boolean } }).rest.retry = false;

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
    void supabase.realtime.setAuth(session?.access_token ?? null).catch(() => undefined);
  }
});
