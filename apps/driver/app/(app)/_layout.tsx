import { useEffect } from "react";
import { ActivityIndicator, AppState, StyleSheet, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { Button, Text } from "@rapidual/ui";
import { DriverPresence } from "@/components/DriverPresence";
import { signOut } from "@/lib/auth";
import { gateFor, homeFor, mayOpen } from "@/lib/roles";
import { useOps } from "@/store/manifest";
import { colors } from "@/theme/tokens";

/** Everyone signs in to one app and sees only their own job. */
export default function AppLayout() {
  const router = useRouter();
  const segments = useSegments();
  const ready = useOps((s) => s.ready);
  const hydrating = useOps((s) => s.hydrating);
  const live = useOps((s) => s.live);
  const roles = useOps((s) => s.roles);
  const hydrate = useOps((s) => s.hydrate);
  const gate = gateFor({ ready, hydrating, live, roles });
  const misplaced = gate === "open" && !mayOpen(segments, roles);

  useEffect(() => {
    if (misplaced) router.replace(homeFor(roles));
  }, [misplaced, roles, router]);

  // New stops and reassignments show when the app comes back to the front.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void hydrate(); });
    return () => sub.remove();
  }, [hydrate]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {gate === "open" && roles.driver ? <DriverPresence /> : null}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.navy900 } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="stop/[id]" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="stops/[stopId]" options={{ animation: "fade" }} />
        <Stack.Screen name="washhq/[orderId]" options={{ animation: "slide_from_right" }} />
      </Stack>
      {gate === "open" && !misplaced ? null : (
        <View style={styles.cover} testID={`gate-${gate}`}>
          {gate === "no_role" ? (
            <>
              <Text variant="title" className="text-center">This account isn't set up yet</Text>
              <Text variant="body" className="mt-3 text-center">Ask dispatch to add you as a driver or WashHQ staff. To order laundry, use the Rapidual app.</Text>
              <Button title="Check again" className="mt-6 self-stretch" testID="gate-retry" onPress={() => void hydrate()} />
              <Button title="Sign out" variant="ghost" className="mt-2" testID="gate-sign-out" onPress={() => void signOut()} />
            </>
          ) : gate === "offline" ? (
            <>
              <Text variant="title" className="text-center">Can't reach Rapidual</Text>
              <Text variant="body" className="mt-3 text-center">Check your connection and try again.</Text>
              <Button title="Try again" className="mt-6 self-stretch" testID="gate-retry" onPress={() => void hydrate()} />
              <Button title="Sign out" variant="ghost" className="mt-2" testID="gate-sign-out" onPress={() => void signOut()} />
            </>
          ) : (
            <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
});
