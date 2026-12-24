import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { supabase } from "./supabase";

/** Sign out and drop on-device account data. Missing stores are skipped. */
export async function clearLocalAccountData(): Promise<void> {
  await unregisterPushToken();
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
  await supabase.auth.signOut();
}

async function unregisterPushToken(): Promise<void> {
  try {
    const notifications = require("expo-notifications") as {
      getExpoPushTokenAsync?: (opts?: { projectId?: string }) => Promise<{ data?: string }>;
      unregisterForNotificationsAsync?: () => Promise<void>;
    };
    const token = await notifications.getExpoPushTokenAsync?.();
    if (token?.data) {
      await supabase.from("push_tokens").delete().eq("token", token.data);
    }
    await notifications.unregisterForNotificationsAsync?.();
  } catch {
    // The server delete also removes every token for this member.
  }
}
