import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { LEGAL_LINKS } from "@rapidual/shared";
import { Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";

export default function Legal() {
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);
  const open = (url: string) => {
    setFailed(null);
    Linking.openURL(url).catch(() => setFailed(url));
  };
  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2">
        <View className="flex-row items-center mb-5">
          <Pressable
            testID="legal-back"
            accessibilityRole="button"
            accessibilityLabel="Back to account"
            onPress={() => router.back()}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
          <Text variant="title">Legal</Text>
        </View>
        {LEGAL_LINKS.map((link) => (
          <Pressable
            key={link.id}
            testID={`legal-${link.id}`}
            accessibilityRole="link"
            accessibilityLabel={link.label}
            accessibilityHint="Opens in your browser"
            onPress={() => open(link.url)}
            style={{ minHeight: 44 }}
            className="flex-row items-center py-4 border-b border-navy-600"
          >
            <Ionicons name="document-text" size={20} color={colors.inkMuted} />
            <Text variant="body" className="flex-1 ml-3">{link.label}</Text>
            <Ionicons name="open-outline" size={18} color={colors.inkFaint} />
          </Pressable>
        ))}
        {failed ? (
          <Text testID="legal-failed" variant="caption" className="mt-3" accessibilityRole="alert">
            {`Couldn't open the page. Go to ${failed.replace("https://", "")} in your browser.`}
          </Text>
        ) : null}
        <Pressable
          testID="delete-account-legal-row"
          accessibilityRole="button"
          accessibilityLabel="Delete account"
          onPress={() => router.push("/(app)/delete-account")}
          style={{ minHeight: 44 }}
          className="flex-row items-center py-4 border-b border-navy-600"
        >
          <Ionicons name="trash" size={20} color={colors.danger} />
          <Text variant="body" className="flex-1 ml-3">Delete account</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
