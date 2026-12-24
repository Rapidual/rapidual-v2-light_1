import { Linking, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { Text } from "@rapidual/ui";
import { signOut } from "@/lib/auth";
import { colors } from "@/theme/tokens";

export default function Account() {
  const router = useRouter();
  return (
    <SafeAreaView testID="account-screen" className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-1">
        <View className="flex-row items-center mb-5">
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
          testID="account-support"
          accessibilityRole="link"
          accessibilityLabel={`Call support, ${SUPPORT_PHONE}`}
          onPress={() => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); }}
          style={{ minHeight: 44 }}
          className="flex-row items-center py-4 border-b border-navy-600"
        >
          <Ionicons name="call" size={20} color={colors.inkMuted} />
          <Text variant="body" className="flex-1 ml-3">Call support</Text>
          <Text variant="body" className="text-primary">{SUPPORT_PHONE}</Text>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  signOut: { marginTop: 24, minHeight: 56, borderRadius: 16, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  signOutText: { color: colors.onPrimary, fontSize: 16, fontWeight: "700" },
});
