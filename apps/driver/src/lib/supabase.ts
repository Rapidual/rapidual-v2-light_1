import "react-native-url-polyfill/auto";
import { Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AUTH_BOOTSTRAP_TIMEOUT_MS, withTimeout } from "@rapidual/utils";
import { env } from "./env";

/** Empty keys used to crash createClient. A placeholder lets the demo boot; requests stay gated on real keys. */
const url = env.supabaseUrl || "http://127.0.0.1:54321";
const anonKey = env.supabaseAnonKey || "demo-anon-key";

/**
 * Native: store the session in the device keychain/keystore via SecureStore.
 * Web: SecureStore is unavailable, fall back to AsyncStorage (localStorage).
 */
const SecureStoreAdapter = {
  getItem: (key: string) => withTimeout(SecureStore.getItemAsync(key), AUTH_BOOTSTRAP_TIMEOUT_MS),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

const storage = Platform.OS === "web" ? AsyncStorage : SecureStoreAdapter;

export const supabase = createClient(url, anonKey, {
  auth: {
    storage,
    flowType: "pkce", // mobile OAuth (Google) returns a code we exchange for a session
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
  },
});

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
    void supabase.realtime.setAuth(session?.access_token ?? null).catch(() => undefined);
  }
});
