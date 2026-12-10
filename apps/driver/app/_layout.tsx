import "../global.css";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { AppErrorBoundary, ErrorFallbackScreen } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { supabase } from "@/lib/supabase";
import { initMonitoring, reportClientError } from "@/lib/monitoring";
import { supabaseConfigured } from "@/data/ops";
import { useSession } from "@/store/session";
import { useOps } from "@/store/manifest";

SplashScreen.preventAutoHideAsync();

function useAuthBootstrap() {
  const { setSession, setInitializing, setDemo } = useSession();
  useEffect(() => {
    if (!supabaseConfigured()) {
      setDemo(true);
      setSession(null);
      setInitializing(false);
      SplashScreen.hideAsync();
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
      void useOps.getState().hydrate();
      SplashScreen.hideAsync();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      setSession(session);
      void useOps.getState().hydrate();
    });
    return () => sub.subscription.unsubscribe();
  }, [setSession, setInitializing, setDemo]);
}

function useProtectedRoute() {
  const segments = useSegments();
  const router = useRouter();
  const { session, initializing, demo } = useSession();
  useEffect(() => {
    if (initializing) return;
    const inAuth = segments[0] === "(auth)";
    const signedIn = Boolean(session) || demo;
    if (!signedIn && !inAuth) router.replace("/(auth)/login");
    else if (signedIn && inAuth) router.replace("/(app)/manifest");
  }, [session, initializing, demo, segments, router]);
}

initMonitoring();

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    reportClientError(error);
  }, [error]);
  return <ErrorFallbackScreen tone="dark" onRetry={() => { void retry(); }} />;
}

export const unstable_settings = {
  screenErrorBoundary: ErrorBoundary,
};

export default function RootLayout() {
  useAuthBootstrap();
  useProtectedRoute();
  return (
    <AppErrorBoundary tone="dark" onError={reportClientError}>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.navy900 }}>
        <SafeAreaProvider>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.navy900 }, animation: "fade" }} />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </AppErrorBoundary>
  );
}
