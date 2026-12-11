import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Screen, Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";

export default function Legal() {
  const router = useRouter();
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-5">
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
      <Pressable
        testID="delete-account-legal-row"
        accessibilityRole="button"
        accessibilityLabel="Delete account"
        onPress={() => router.push("/delete-account")}
        style={{ minHeight: 44, justifyContent: "center" }}
        className="flex-row items-center py-4 border-b border-navy-500"
      >
        <Ionicons name="trash" size={20} color={colors.danger} />
        <Text variant="body" className="flex-1 ml-3">Delete account</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
      </Pressable>
    </Screen>
  );
}
