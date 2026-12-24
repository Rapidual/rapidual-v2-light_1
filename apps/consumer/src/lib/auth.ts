import { Platform } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { checkoutStorageKey, clearCheckoutOnSignOut } from "./checkoutAttempt";
import { unregisterCurrentPushToken } from "./push";
import { useShift } from "@/staff/store/shift";
import { supabase } from "./supabase";

// Dismisses the in-app browser automatically once auth completes.
WebBrowser.maybeCompleteAuthSession();

// rapidual:// on native, http://localhost:8081 on web — matches config.toml redirect URLs.
const redirectTo = Linking.createURL("/");

export async function signUpWithEmail(email: string, password: string, fullName: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName }, emailRedirectTo: redirectTo },
  });
  if (error) throw error;
  return data;
}

export async function signInWithEmail(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export const isAppleAuthAvailable = () =>
  Platform.OS === "ios" ? AppleAuthentication.isAvailableAsync() : Promise.resolve(false);

export async function signInWithApple() {
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });
  if (!credential.identityToken) throw new Error("Apple did not return an identity token.");
  const { error } = await supabase.auth.signInWithIdToken({
    provider: "apple",
    token: credential.identityToken,
  });
  if (error) throw error;
  if (credential.authorizationCode) {
    // Best-effort. Sign-in already succeeded. Delete-account revokes this token later.
    void supabase.functions.invoke("delete-account", {
      body: { action: "link-apple", authorizationCode: credential.authorizationCode },
    }).catch(() => undefined);
  }
}

export type AppleConfirm =
  /** Not an Apple account, or Apple's prompt isn't on this phone. */
  | { status: "not_needed" }
  | { status: "confirmed"; code: string }
  | { status: "canceled" };

/**
 * Asks an Apple account to confirm before it is deleted. The one-time code
 * lets the server revoke Sign in with Apple, which Apple requires. A code
 * lasts five minutes, so ask right before deleting.
 */
export async function confirmAppleForDeletion(): Promise<AppleConfirm> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  const providers: unknown[] = [
    user?.app_metadata.provider,
    ...(Array.isArray(user?.app_metadata.providers) ? user.app_metadata.providers : []),
    ...(user?.identities ?? []).map((identity) => identity.provider),
  ];
  if (!providers.includes("apple") || !(await isAppleAuthAvailable())) return { status: "not_needed" };
  try {
    const credential = await AppleAuthentication.signInAsync();
    return credential.authorizationCode ? { status: "confirmed", code: credential.authorizationCode } : { status: "not_needed" };
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "ERR_REQUEST_CANCELED") return { status: "canceled" };
    // Apple's prompt broke. That must not trap the account. The server still has the token from sign-in.
    return { status: "not_needed" };
  }
}

export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error("Could not start Google sign-in.");

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return; // user dismissed

  const { queryParams } = Linking.parse(result.url);
  const code = queryParams?.code;
  if (typeof code !== "string") throw new Error("No authorization code returned.");

  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) throw exchangeError;
}

export async function signOut() {
  // A driver goes off the clock and off the map before the session goes.
  if (useShift.getState().status === "online") await useShift.getState().goOffline();
  useShift.getState().reset();
  await unregisterCurrentPushToken();
  const key = checkoutStorageKey();
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  await clearCheckoutOnSignOut(key);
}
