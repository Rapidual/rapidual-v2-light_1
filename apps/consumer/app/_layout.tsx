import "../global.css";
import { EDGE_BACK } from "@/lib/swipeBack";
import { useEffect, useRef } from "react";
import { useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments, type ErrorBoundaryProps, type Href } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { palette, setFeel, ThemeProvider } from "@rapidual/ui";
import { tick } from "@/lib/haptics";
import { useAuthBootstrap } from "@/lib/authBootstrap";
import { useSplash } from "@/lib/splash";
import { initMonitoring, reportClientError } from "@/lib/monitoring";
import { CrashBoundary, CrashScreen } from "@/components/CrashScreen";
import { FeedbackHost } from "@/feedback/FeedbackHost";
import { hydrateAll, useLiveHydration } from "@/lib/hydrate";
import { homeOf, launchMode } from "@/lib/modes";
import { takeLink } from "@/lib/links";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";
import { DriverPresenceHost } from "@/staff/components/DriverPresenceHost";
import { StripeGate } from "@/components/StripeGate";
import { isBrandNew } from "@/lib/details";
import { usePushRegistration } from "@/lib/push";
import { OfflinePill } from "@/components/OfflinePill";
import { useAbandoned } from "@/store/abandoned";
import { useOnline, useOnReconnect, useWatchConnection } from "@/store/online";

SplashScreen.preventAutoHideAsync().catch(() => undefined);

function isLaunchRoute(segments: readonly string[]): boolean {
  return segments.length === 0 || segments[0] === "index";
}

/** Knows this account's jobs: from the phone first, so launch never waits on the network, then from the server. */
function useAccountRoles() {
  const userId = useSession((s) => s.session?.user.id ?? null);
  const restored = useRoles((s) => s.restored);
  const refresh = useRoles((s) => s.refresh);
  useEffect(() => {
    if (userId && restored) void refresh(userId);
  }, [userId, restored, refresh]);
}

/** Redirect between the (auth) group and the app based on session state. */
function useProtectedRoute() {
  const segments = useSegments();
  const router = useRouter();
  const { session, initializing, holding } = useSession();
  const restored = useRoles((s) => s.restored);
  /** A link someone opened before signing in. It opens once they have. */
  const headed = useRef<string | null>(null);

  useEffect(() => {
    if (initializing || holding) return;
    const atLaunch = isLaunchRoute(segments);
    const inAuthGroup = segments[0] === "(auth)";

    if (!session) {
      headed.current = takeLink() ?? headed.current;
      if (!inAuthGroup) router.replace("/(auth)/welcome");
    } else if (restored && (inAuthGroup || atLaunch)) {
      const link = headed.current;
      headed.current = null;
      takeLink();
      if (inAuthGroup && isBrandNew(session.user)) {
        router.replace("/onboarding");
      } else {
        const { lastMode, roles, userId } = useRoles.getState();
        router.replace(homeOf(userId === session.user.id ? launchMode(lastMode, roles) : "customer"));
      }
      if (link) router.push(link as Href);
    } else {
      // Signed in, and the link has already opened its screen.
      takeLink();
    }
  }, [session, initializing, holding, restored, segments, router]);
}

initMonitoring();
setFeel(tick);
void useRoles.getState().restore();

/** One screen broke. The rest of the app is still there. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { reportClientError(error); }, [error]);
  return <CrashScreen onRetry={() => { void retry(); }} />;
}

/** Outside everything, for a crash in the frame around the screens. */
export default function Root() {
  return (
    <>
      <CrashBoundary onError={reportClientError}>
        <RootLayout />
      </CrashBoundary>
      {/* Outside the app, so a crash can be reported from the crash itself. If this breaks, only this goes. */}
      <CrashBoundary onError={reportClientError} instead={null}><FeedbackHost /></CrashBoundary>
    </>
  );
}

function RootLayout() {
  // Follows the phone, and so does Drive. WashHQ and Admin are always dark.
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const colors = palette[scheme];
  const { offline } = useAuthBootstrap();
  const online = useOnline((s) => s.online);
  useWatchConnection();
  // Back on: send what was waiting, and replace anything on screen that was from before.
  useOnReconnect(() => { void useAbandoned.getState().flush(); if (useSession.getState().session) void hydrateAll(); });
  useEffect(() => useAbandoned.persist.onFinishHydration((s) => { void s.flush(); }), []);
  useLiveHydration();
  useAccountRoles();
  useProtectedRoute();
  useSplash(!useSession((s) => s.initializing), isLaunchRoute(useSegments()));
  usePushRegistration();

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ThemeProvider scheme={scheme}>
      {/* The phone already knows its own notch. Without this, the first frame waits to measure it. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <StripeGate>
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
          <DriverPresenceHost />
          <Stack
          screenOptions={{
            ...EDGE_BACK,
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
            animation: "fade",
          }}
        >
          <Stack.Screen name="(drive)" />
          <Stack.Screen name="(washhq)" />
          <Stack.Screen name="(admin)" />
          <Stack.Screen name="(partner)" />
          <Stack.Screen name="(building)" />
          <Stack.Screen name="sell" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="become-a-driver" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="my-details" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="onboarding" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="schedule" options={{ animation: "slide_from_bottom" }} />
          <Stack.Screen name="pickup-now" options={{ animation: "slide_from_bottom" }} />
          <Stack.Screen name="address/search" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="address/door" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="help/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="shop/report/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="address/confirm" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="address/waitlist" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="addresses" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="track" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="orders/[orderId]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="rewards" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="refer" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="shop/[chain]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="shop/item/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="shop/order/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="shop/cart" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="recurring" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="notifications" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="payment-methods" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="impact" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="bag-tags/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="receipt/[id]" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="report/[id]" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
          <Stack.Screen name="legal" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="delete-account" options={{ animation: "slide_from_right", gestureEnabled: true }} />
          <Stack.Screen name="rate/[id]" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
          </Stack>
          <OfflinePill show={offline || !online} />
        </StripeGate>
      </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
