import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { Session } from "@supabase/supabase-js";
import {
  AUTH_BOOTSTRAP_TIMEOUT_MS,
  parseStoredAuthSession,
  supabaseAuthStorageKey,
  withTimeout,
} from "@rapidual/utils";
import { env } from "./env";

function authUrl(): string {
  return env.supabaseUrl || "http://127.0.0.1:54321";
}

async function readStored(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    const { default: AsyncStorage } = await import("@react-native-async-storage/async-storage");
    return AsyncStorage.getItem(key);
  }
  return withTimeout(SecureStore.getItemAsync(key), AUTH_BOOTSTRAP_TIMEOUT_MS);
}

export async function readCachedAuthSession(): Promise<Session | null> {
  const key = supabaseAuthStorageKey(authUrl());
  if (!key) return null;
  const raw = await readStored(key);
  return parseStoredAuthSession(raw) as Session | null;
}
