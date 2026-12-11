import "../global.css";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { ThemeProvider } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { supabase } from "@/lib/supabase";
import { supabaseConfigured } from "@/data/ops";
import { useSession } from "@/store/session";
import { useOps } from "@/store/manifest";
import { usePushRegistration } from "@/lib/push";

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

export default function RootLayout() {
  useAuthBootstrap();
  useProtectedRoute();
  usePushRegistration();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ThemeProvider scheme="dark">
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: "fade" }} />
      </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
