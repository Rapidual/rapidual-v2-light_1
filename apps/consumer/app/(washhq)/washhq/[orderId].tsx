import { bagName } from "@/lib/bagName";
import { bagFor } from "@/staff/lib/outbox";
import { cleanBagTag } from "@rapidual/shared";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams } from "expo-router";
import { Card, Text, useScrollEnd, EmptyState } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import { BagScanner } from "@/staff/components/BagScanner";
import { IntakeOrder, intakeStep } from "@/staff/components/IntakeOrder";
import { failure, success } from "@/staff/lib/haptics";
import { useBenchRefresh } from "@/staff/store/bench";
import { foundWords, useMissingRefresh } from "@/staff/store/missing";
import { useOps } from "@/staff/store/manifest";
import { colors } from "@/staff/theme/tokens";
import { useGoBack } from "@/hooks/useGoBack";

export default function WashOrder() {
  const goBack = useGoBack("/(washhq)/washhq");
  const scrollEnd = useScrollEnd();
  const params = useLocalSearchParams<{ orderId: string }>();
  const orderId = typeof params.orderId === "string" ? params.orderId : "";
  const bags = useOps((s) => s.world.bags).filter((b) => b.orderId === orderId);
  const intakeScan = useOps((s) => s.intakeScan);
  useBenchRefresh();
  useMissingRefresh();
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  const onScan = async (code: string) => {
    const tag = cleanBagTag(code), problem = await intakeScan(tag, orderId);
    if (problem) failure();
    else success();
    const { took, found, world } = useOps.getState(), bag = bagFor(world, tag);
    setMessage(problem ? { text: problem, bad: true } : { bad: false, text: took?.added ? `One more bag. That's ${took.bags}.` : found ? foundWords(found) : bag && bag.orderId !== orderId ? `${bagName(bag)} is in. It's on a different order.` : `${bag ? bagName(bag) : tag} is in` });
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2 flex-row items-center">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title" className="ml-2">Order</Text>
      </View>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingTop: 16, paddingBottom: scrollEnd, width: "100%", maxWidth: 720, alignSelf: "center" }} keyboardShouldPersistTaps="handled">
        {bags.length === 0 ? (
          <EmptyState
            testID="wash-order-missing"
            icon={<Ionicons name="qr-code-outline" size={32} color={colors.ink3} />}
            title="No bags on this order"
            body="They may already be on their way back."
            action={{ label: "Back to intake", onPress: goBack, testID: "wash-order-back" }}
          />
        ) : <>
        {intakeStep(bags) === "scan" || intakeStep(bags) === "count" ? <View className="mb-4"><BagScanner onScan={(code) => void onScan(code)} /></View> : null}
        {message ? <Text testID="scan-notice" accessibilityRole="alert" className={`${message.bad ? "text-danger" : "text-ink"} text-sm mb-4`}>{message.text}</Text> : null}
        <IntakeOrder orderId={orderId} />
        <Text variant="heading" className="mt-6 mb-3">Bags</Text>
        <Card>
          {bags.map((bag) => (
            <View key={bag.id} className="flex-row flex-wrap items-center py-2" style={{ columnGap: 12 }}>
              <Ionicons name="qr-code" size={16} color={colors.orange} />
              <Text variant="body" className="flex-1 text-sm" style={{ minWidth: 180 }}>{bagName(bag)}</Text>
              <Text variant="caption">{BAG_CUSTODY_LABEL[bag.custody]}</Text>
            </View>
          ))}
        </Card>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}
