import { Linking, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { Button, Text } from "@rapidual/ui";
import { ModeSwitch } from "@/components/ModeSwitch";
import { signOut } from "@/lib/auth";
import type { Mode } from "@/lib/modes";
import { useSession } from "@/store/session";
import { colors } from "@/staff/theme/tokens";

/** Account for every staff mode. Profile, legal, and deletion are the same screens customers use. */
export function StaffAccount({ mode }: { mode: Exclude<Mode, "customer"> }) {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const name = (user?.user_metadata?.full_name as string | undefined) ?? user?.email ?? "Your account";
  return (
    <SafeAreaView testID="account-screen" className="flex-1 bg-bg" edges={["top"]}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Text variant="title" className="pt-2">Account</Text>
        <Text variant="body" className="mt-1 mb-5 text-ink-2">{name}</Text>
        <ModeSwitch current={mode} />
        <View className="mt-5">
          <Pressable
            testID="account-support"
            accessibilityRole="link"
            accessibilityLabel={`Call support, ${SUPPORT_PHONE}`}
            onPress={() => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); }}
            style={{ minHeight: 44 }}
            className="flex-row items-center py-4 border-b border-line"
          >
            <Ionicons name="call" size={20} color={colors.inkMuted} />
            <Text variant="body" className="flex-1 ml-3">Call support</Text>
            <Text variant="body" className="text-primary">{SUPPORT_PHONE}</Text>
          </Pressable>
          <Pressable
            testID="account-legal-row"
            accessibilityRole="button"
            accessibilityLabel="Legal"
            onPress={() => router.push("/legal")}
            style={{ minHeight: 44 }}
            className="flex-row items-center py-4 border-b border-line"
          >
            <Ionicons name="document-text" size={20} color={colors.inkMuted} />
            <Text variant="body" className="flex-1 ml-3">Legal</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
        </View>
        <Button title="Sign out" variant="secondary" className="mt-6" testID="account-sign-out" onPress={() => void signOut()} />
      </ScrollView>
    </SafeAreaView>
  );
}
