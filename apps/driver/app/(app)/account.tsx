import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Text } from "@rapidual/ui";
import { EarningsTabBar } from "@/components/earnings/Chrome";
import { signOut } from "@/lib/auth";
import { useOps } from "@/store/manifest";
import { earn } from "@/theme/earnings";

export default function Account() {
  const router = useRouter();
  const name = useOps((s) => s.driverName);
  return (
    <SafeAreaView testID="account-screen" style={styles.screen} edges={["top"]}>
      <Text accessibilityRole="header" style={styles.title}>Account</Text>
      <View style={styles.card}>
        <Text style={styles.name}>{name || "Driver"}</Text>
        <Text style={styles.meta}>Signed in</Text>
      </View>
      <Pressable
        testID="account-legal-row"
        accessibilityRole="button"
        accessibilityLabel="Legal"
        onPress={() => router.push("/(app)/legal")}
        style={styles.legal}
      >
        <Text style={styles.legalText}>Legal</Text>
      </Pressable>
      <Pressable testID="account-sign-out" accessibilityRole="button" accessibilityLabel="Sign out" onPress={() => void signOut()} style={styles.button}>
        <Text style={styles.buttonText}>Sign out</Text>
      </Pressable>
      <View style={styles.flex} />
      <EarningsTabBar current="account" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: earn.bg, paddingHorizontal: 20 },
  flex: { flex: 1 },
  title: { color: earn.ink, fontSize: 28, fontWeight: "700", marginTop: 12, marginBottom: 16 },
  card: { backgroundColor: earn.surface, borderRadius: 18, padding: 16 },
  name: { color: earn.ink, fontSize: 18, fontWeight: "600" },
  meta: { color: earn.ink2, marginTop: 4 },
  legal: { marginTop: 12, minHeight: 44, justifyContent: "center" },
  legalText: { color: earn.ink, fontSize: 16, fontWeight: "600" },
  button: { marginTop: 16, minHeight: 56, borderRadius: 16, backgroundColor: earn.primary, alignItems: "center", justifyContent: "center" },
  buttonText: { color: earn.onPrimary, fontSize: 16, fontWeight: "700" },
});
