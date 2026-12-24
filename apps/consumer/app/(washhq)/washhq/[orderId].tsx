import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Card, Text, useScrollEnd } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import { BagScanner } from "@/staff/components/BagScanner";
import { IntakeOrder, intakeStep } from "@/staff/components/IntakeOrder";
import { failure, success } from "@/staff/lib/haptics";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";

export default function WashOrder() {
  const scrollEnd = useScrollEnd();
  const params = useLocalSearchParams<{ orderId: string }>();
  const orderId = typeof params.orderId === "string" ? params.orderId : "";
  const router = useRouter();
  const bags = useOps((s) => s.world.bags).filter((b) => b.orderId === orderId);
  const intakeScan = useOps((s) => s.intakeScan);
  const [message, setMessage] = useState<string | null>(null);

  const onScan = async (code: string) => {
    const problem = await intakeScan(code);
    if (problem) failure();
    else success();
    setMessage(problem);
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-row items-center">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" className="ml-2">Order</Text>
      </View>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingTop: 16, paddingBottom: scrollEnd }} keyboardShouldPersistTaps="handled">
        {intakeStep(bags) === "scan" ? <View className="mb-4"><BagScanner onScan={(code) => void onScan(code)} /></View> : null}
        {message ? <Text testID="scan-notice" accessibilityRole="alert" className="text-danger text-sm mb-4">{message}</Text> : null}
        <IntakeOrder orderId={orderId} />
        <Text variant="heading" className="mt-6 mb-3">Bags</Text>
        <Card>
          {bags.length === 0 ? <Text variant="caption">No bag tags on this order.</Text> : null}
          {bags.map((bag) => (
            <View key={bag.id} className="flex-row items-center py-2">
              <Ionicons name="qr-code" size={16} color={colors.orange} />
              <Text variant="body" className="ml-3 flex-1 text-sm">{bag.tagId}</Text>
              <Text variant="caption">{BAG_CUSTODY_LABEL[bag.custody]}</Text>
            </View>
          ))}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}
