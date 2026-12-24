import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { supabase } from "@/lib/supabase";

export default function Track() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [label, setLabel] = useState("Your bags");

  useEffect(() => {
    const orderId = typeof id === "string" ? id : "";
    if (!orderId) return;
    void supabase.from("orders").select("stage, bag_count, scheduled_for").eq("id", orderId).maybeSingle().then(({ data }) => {
      if (!data) return;
      setLabel(`${data.bag_count ?? 0} bags · ${String(data.stage).replaceAll("_", " ")}`);
    });
  }, [id]);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={{ minWidth: 44, minHeight: 44, justifyContent: "center" }}
        >
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" className="mt-2">Track</Text>
        <Text variant="body" className="mt-3">{label}</Text>
      </View>
    </SafeAreaView>
  );
}
