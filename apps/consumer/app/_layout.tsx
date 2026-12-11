import "../global.css";
import { useEffect } from "react";
import { Text } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { ThemeProvider } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { useAuthBootstrap } from "@/lib/authBootstrap";
import { initMonitoring } from "@/lib/monitoring";
import { useLiveHydration } from "@/lib/hydrate";
import { useSession } from "@/store/session";
import { StripeGate } from "@/components/StripeGate";
import { usePushRegistration } from "@/lib/push";

SplashScreen.preventAutoHideAsync();

function isLaunchRoute(segments: readonly string[]): boolean {
  return segments.length === 0 || segments[0] === "index";
}

/** Redirect between the (auth) group and the app based on session state. */
function useProtectedRoute() {
  const segments = useSegments();
  const router = useRouter();
  const { session, initializing } = useSession();

  useEffect(() => {
    if (initializing) return;
    const atLaunch = isLaunchRoute(segments);
    const inAuthGroup = segments[0] === "(auth)";

    if (!session && !inAuthGroup) {
      router.replace("/(auth)/welcome");
    } else if (session && (inAuthGroup || atLaunch)) {
      router.replace("/(tabs)");
    }
  }, [session, initializing, segments, router]);
}

initMonitoring();

export default function RootLayout() {
  const { offline } = useAuthBootstrap();
  useLiveHydration();
  useProtectedRoute();
  usePushRegistration();

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ThemeProvider scheme="light">
      <SafeAreaProvider>
        <StripeGate>
          <BottomSheetModalProvider>
          <StatusBar style="dark" />
          {offline ? (
            <Text accessibilityLiveRegion="polite" style={{ textAlign: "center", color: colors.ink, paddingTop: 54, paddingHorizontal: 16 }}>
              You're offline.
            </Text>
          ) : null}
          <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
            animation: "fade",
          }}
        >
          <Stack.Screen name="onboarding" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="wardrobe" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="schedule" options={{ animation: "slide_from_bottom" }} />
          <Stack.Screen name="address/search" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="address/confirm" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="address/waitlist" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="addresses" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="track" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="orders/[orderId]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="rewards" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="refer" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="link-accounts" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="retailer/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="cart" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="recurring" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="notifications" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="payment-methods" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="impact" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="bag-tags/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="receipt/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="report/[id]" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
          <Stack.Screen name="legal" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="delete-account" options={{ animation: "slide_from_right", gestureEnabled: true }} />
          <Stack.Screen name="chat" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="rate/[id]" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
          </Stack>
          </BottomSheetModalProvider>
        </StripeGate>
      </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
