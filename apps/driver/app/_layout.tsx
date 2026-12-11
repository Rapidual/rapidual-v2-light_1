import "../global.css";
import { useEffect } from "react";
import { Text } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { ThemeProvider } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { useAuthBootstrap } from "@/lib/authBootstrap";
import { useSession } from "@/store/session";
import { usePushRegistration } from "@/lib/push";

SplashScreen.preventAutoHideAsync();

function isLaunchRoute(segments: readonly string[]): boolean {
  return segments.length === 0 || segments[0] === "index";
}

function useProtectedRoute() {
  const segments = useSegments();
  const router = useRouter();
  const { session, initializing, demo } = useSession();
  useEffect(() => {
    if (initializing) return;
    const atLaunch = isLaunchRoute(segments);
    const inAuth = segments[0] === "(auth)";
    const signedIn = Boolean(session) || demo;
    if (!signedIn && !inAuth) router.replace("/(auth)/login");
    else if (signedIn && (inAuth || atLaunch)) router.replace("/(app)/manifest");
  }, [session, initializing, demo, segments, router]);
}

export default function RootLayout() {
  const { offline } = useAuthBootstrap();
  useProtectedRoute();
  usePushRegistration();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ThemeProvider scheme="dark">
      <SafeAreaProvider>
        <StatusBar style="light" />
        {offline ? (
          <Text accessibilityLiveRegion="polite" style={{ textAlign: "center", color: colors.ink, paddingTop: 54, paddingHorizontal: 16 }}>
            You're offline.
          </Text>
        ) : null}
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "fade" }} />
      </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
