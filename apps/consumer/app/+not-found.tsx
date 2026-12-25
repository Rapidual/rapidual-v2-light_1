import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { EmptyState } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** An old or mistyped link. */
export default function NotFound() {
  const router = useRouter();
  const colors = useColors();
  return (
    <SafeAreaView className="flex-1 bg-bg">
      <View className="flex-1 justify-center px-5">
        <EmptyState
          testID="not-found"
          icon={<Ionicons name="compass-outline" size={32} color={colors.ink3} />}
          title="This page isn't here"
          body="The link may be old or have a typo."
          action={{ label: "Go to Home", onPress: () => router.replace("/"), testID: "not-found-home" }}
        />
      </View>
    </SafeAreaView>
  );
}
