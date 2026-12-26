import "../global.css";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments } from "expo-router";
import * as Network from "expo-network";
import * as SplashScreen from "expo-splash-screen";
import { ThemeProvider } from "@rapidual/ui";
import { QueueSheet } from "@/components/QueueSheet";
import { SyncBanner } from "@/components/SyncBanner";
import { flushBufferedTrail, setTrackingContext, startTracking, stopTracking } from "@/location/tracker";
import { bootOffline, setOfflineUser, setOnline } from "@/offline/runtime";
import { useRoute } from "@/store/route";
import { useSession } from "@/store/session";

SplashScreen.preventAutoHideAsync().catch(() => undefined);

function Guard() {
  const session = useSession((s) => s.session);
  const ready = useSession((s) => s.ready);
  const segments = useSegments();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    const onLogin = segments[0] === "login";
    if (!session && !onLogin) router.replace("/login");
    if (session && onLogin) router.replace("/");
  }, [ready, session, segments, router]);
  return null;
}

function FieldOpsHost() {
  const userId = useSession((s) => s.session?.user.id ?? null);
  const hydrate = useRoute((s) => s.hydrate);
  const stops = useRoute((s) => s.world.stops);
  const [queueOpen, setQueueOpen] = useState(false);

  useEffect(() => {
    void bootOffline(userId);
    setOfflineUser(userId);
    if (userId) void hydrate(userId);
  }, [userId, hydrate]);

  useEffect(() => {
    let alive = true;
    const read = async () => {
      const state = await Network.getNetworkStateAsync();
      if (!alive) return;
      const online = state.isConnected !== false && state.isInternetReachable !== false;
      setOnline(online);
      if (online) void flushBufferedTrail();
    };
    void read();
    const timer = setInterval(() => void read(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const next = stops.find((stop) => stop.status !== "completed" && stop.status !== "exception" && stop.lat != null && stop.lng != null);
    setTrackingContext({
      userId,
      routeId: next?.routeId ?? stops[0]?.routeId ?? null,
      nextStop: next && next.lat != null && next.lng != null ? { lat: next.lat, lng: next.lng } : null,
    });
    if (userId) void startTracking();
    else void stopTracking();
    return () => {
      if (!userId) void stopTracking();
    };
  }, [userId, stops]);

  if (!userId) return null;
  return (
    <View>
      <SyncBanner onOpen={() => setQueueOpen(true)} />
      <QueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} />
    </View>
  );
}

export default function RootLayout() {
  const bootstrap = useSession((s) => s.bootstrap);
  const ready = useSession((s) => s.ready);
  useEffect(() => {
    void bootstrap().finally(() => {
      void SplashScreen.hideAsync();
    });
  }, [bootstrap]);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider scheme="dark" roomy>
          <StatusBar style="light" />
          <Guard />
          <View className="flex-1 bg-bg" style={{ flex: 1, backgroundColor: "#0B1220" }}>
            <FieldOpsHost />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#0B1220" } }}>
              <Stack.Screen name="login" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="stop/[id]" />
            </Stack>
          </View>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
