import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { supabase } from "./supabase";

/** Sign out and drop on-device account data. Missing stores are skipped. */
export async function clearLocalAccountData(): Promise<void> {
  // The server already removed this phone from every list when it deleted the account. Asking Apple for a token
  // here could wait forever, and left someone on "Your account is deleted" with a Done button that did nothing.
  try {
    const notifications = require("expo-notifications") as { unregisterForNotificationsAsync?: () => Promise<void> };
    void notifications.unregisterForNotificationsAsync?.()?.catch(() => undefined);
  } catch {
    // Not in this build.
  }
  try {
    await SecureStore.deleteItemAsync("sb-rapidual-auth-token");
  } catch {
    // Session removal is also handled by sign-out.
  }
  try {
    await AsyncStorage.clear();
  } catch {
    // Storage may already be empty.
  }
  try {
    const mmkvModule = require("react-native-mmkv") as { MMKV?: new () => { clearAll: () => void } };
    if (mmkvModule.MMKV) new mmkvModule.MMKV().clearAll();
  } catch {
    // MMKV is not in this build.
  }
  try {
    const sqlite = require("expo-sqlite") as { deleteDatabaseAsync?: (name: string) => Promise<void> };
    if (sqlite.deleteDatabaseAsync) await sqlite.deleteDatabaseAsync("rapidual");
  } catch {
    // SQLite is not in this build.
  }
  // Only here. The server has nobody left to sign out, and an answer of "who?" must not keep them signed in.
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
}
