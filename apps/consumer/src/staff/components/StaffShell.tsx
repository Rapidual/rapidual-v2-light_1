import { EDGE_BACK } from "@/lib/swipeBack";
import { useEffect, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter } from "expo-router";
import { Button, Text, ThemeProvider, Skeleton } from "@rapidual/ui";
import { gateFor, homeOf, launchMode, type Mode } from "@/lib/modes";
import { useRoles } from "@/store/roles";
import { RETRY_MS, useOps } from "@/staff/store/manifest";
import { useOutbox } from "@/staff/store/outbox";
import { colors } from "@/staff/theme/tokens";

/** Leaving takes an instant. The explanation is only for when it doesn't happen. */
export const STUCK_MS = 2000;

type StaffMode = Exclude<Mode, "customer" | "partner">;

const WHO: Record<StaffMode, string> = {
  driver: "This account isn't a driver yet",
  washhq: "This account isn't on the WashHQ team",
  admin: "This account isn't an admin",
};

/** The frame around a staff mode: dark theme, live route data, and the check that this job is theirs. */
export function StaffShell({ mode, screens }: { mode: StaffMode; screens: readonly { name: string; fade?: boolean }[] }) {
  const router = useRouter();
  const ready = useOps((s) => s.ready);
  const hydrating = useOps((s) => s.hydrating);
  const live = useOps((s) => s.live);
  const roles = useOps((s) => s.roles);
  const hydrate = useOps((s) => s.hydrate);
  const remember = useRoles((s) => s.remember);
  const gate = gateFor(mode, { ready, hydrating, live, roles });

  // New stops and reassignments show when the mode opens and when the app comes back to the front.
  useEffect(() => {
    void hydrate();
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void hydrate(); });
    return () => sub.remove();
  }, [hydrate]);

  // Work saved on this phone goes as soon as there's signal, without the driver thinking about it.
  const waiting = useOutbox((s) => s.items.length > 0);
  const sendPending = useOps((s) => s.sendPending);
  useEffect(() => {
    if (mode !== "driver" || !waiting) return;
    const timer = setInterval(() => void sendPending(), RETRY_MS);
    return () => clearInterval(timer);
  }, [mode, waiting, sendPending]);

  useEffect(() => { if (gate === "open") remember(mode); }, [gate, mode, remember]);

  // Only jobs the server gave this account are ever offered. An old link or
  // notification can still point here, so it goes home before anything shows.
  const [stuck, setStuck] = useState(false);
  const mine = useOps((s) => s.userId);
  useEffect(() => {
    if (gate !== "no_role") {
      setStuck(false);
      return;
    }
    const { lastMode } = useRoles.getState();
    router.replace(homeOf(launchMode(lastMode === mode ? null : lastMode, roles)));
    if (mine) void useRoles.getState().refresh(mine);
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, [gate, mine, mode, roles, router]);

  const toCustomer = () => {
    remember("customer");
    router.replace("/(tabs)");
  };

  return (
    <ThemeProvider scheme="dark" roomy>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        <Stack screenOptions={{ ...EDGE_BACK, headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Screen name="(tabs)" />
          {screens.map((s) => <Stack.Screen key={s.name} name={s.name} options={{ animation: s.fade ? "fade" : "slide_from_right" }} />)}
        </Stack>
        {gate === "open" ? null : (
          <View style={styles.cover} testID={`gate-${gate}`}>
            {gate === "loading" || (gate === "no_role" && !stuck) ? (
              <Skeleton label="Loading" className="self-stretch" />
            ) : (
              <>
                <Text variant="title" className="text-center">{gate === "no_role" ? WHO[mode] : "Can't reach Rapidual"}</Text>
                <Text variant="body" className="mt-3 text-center">
                  {gate === "no_role" ? "If that's wrong, ask Rapidual to check your account." : "Check your connection and try again."}
                </Text>
                <Button title={gate === "no_role" ? "Check again" : "Try again"} className="mt-6 self-stretch" testID="gate-retry" onPress={() => void hydrate()} />
                <Button title="Go to ordering" variant="ghost" className="mt-2" testID="gate-customer" onPress={toCustomer} />
              </>
            )}
          </View>
        )}
      </View>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
});
