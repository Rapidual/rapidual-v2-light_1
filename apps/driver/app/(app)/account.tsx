import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text } from "@rapidual/ui";
import { EarningsTabBar } from "@/components/earnings/Chrome";
import { signOut } from "@/lib/auth";
import { colors } from "@/theme/tokens";

export default function Account() {
  const router = useRouter();
  return (
    <SafeAreaView testID="account-screen" className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-1">
        <View className="flex-row items-center mb-5">
          <Pressable
            testID="account-back"
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
          <Text variant="title">Account</Text>
        </View>
        <Pressable
          testID="account-legal-row"
          accessibilityRole="button"
          accessibilityLabel="Legal"
          onPress={() => router.push("/(app)/legal")}
          style={{ minHeight: 44 }}
          className="flex-row items-center py-4 border-b border-navy-600"
        >
          <Ionicons name="document-text" size={20} color={colors.inkMuted} />
          <Text variant="body" className="flex-1 ml-3">Legal</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
        </Pressable>
        <Pressable
          testID="account-sign-out"
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          onPress={() => void signOut()}
          style={styles.signOut}
        >
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </View>
      <EarningsTabBar current="account" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  signOut: { marginTop: 24, minHeight: 56, borderRadius: 16, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  signOutText: { color: colors.onPrimary, fontSize: 16, fontWeight: "700" },
});
