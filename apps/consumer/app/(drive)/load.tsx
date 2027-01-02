import { bagName } from "@/lib/bagName";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { cleanBagTag, hamperCode, showHamper } from "@rapidual/shared";
import { Button, Card, EmptyState, Text, useScrollEnd } from "@rapidual/ui";
import { useGoBack } from "@/hooks/useGoBack";
import { Header } from "@/sameday/parts";
import { BagScanner } from "@/staff/components/BagScanner";
import { loadingToday } from "@/staff/components/LoadCard";
import { PendingNotice } from "@/staff/components/PendingNotice";
import { failure, success } from "@/staff/lib/haptics";
import { ocToday } from "@/staff/lib/ocDate";
import { useOps } from "@/staff/store/manifest";
import { useColors } from "@/theme/tokens";

const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

/** At WashHQ: each clean bag is scanned into the car, and the phone says which stop it's for. */
export default function LoadCar() {
  const colors = useColors();
  const goBack = useGoBack("/(drive)/manifest");
  const scrollEnd = useScrollEnd();
  const world = useOps((s) => s.world), userId = useOps((s) => s.userId), loadBag = useOps((s) => s.loadBag);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const list = loadingToday(world, userId, ocToday()), left = list.reduce((n, l) => n + l.left.length, 0);
  const onScan = async (code: string) => {
    const tag = cleanBagTag(code), { problem, stopId } = await loadBag(tag);
    if (problem) { failure(); setNotice({ text: problem, bad: true }); return; }
    success();
    const now = loadingToday(useOps.getState().world, userId, ocToday()).find((l) => l.stop.id === stopId);
    setNotice({ text: now ? `${now.stop.customerName}, ${now.bags.length - now.left.length} of ${now.bags.length} in the car` : `${hamperCode(tag) ? showHamper(tag) : tag} is in the car`, bad: false });
  };
  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: scrollEnd }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Header title="Load your car" onBack={goBack} />
        <PendingNotice />
        <View testID="load-screen">
          {left > 0 ? <BagScanner onScan={(code) => void onScan(code)} /> : null}
          {notice ? (
            <View className="flex-row items-center my-3" accessible accessibilityRole="alert" accessibilityLabel={notice.text} testID="load-notice">
              <Ionicons name={notice.bad ? "alert-circle" : "checkmark-circle"} size={22} color={notice.bad ? colors.danger : colors.success} />
              <Text variant="headline" className={`ml-2 flex-1 ${notice.bad ? "text-danger" : ""}`}>{notice.text}</Text>
            </View>
          ) : null}
          {left === 0 ? <EmptyState testID="load-done" title={list.length > 0 ? "Every bag is in your car" : "Nothing to load right now"} action={{ label: "Back to route", onPress: goBack, testID: "load-back" }} /> : null}
          {list.map(({ stop, bags, left: missing }) => (
            <Card key={stop.id} className="mt-4" testID={`load-stop-${stop.id}`}>
              <View className="flex-row items-center">
                <View className="flex-1">
                  <Text variant="headline">{stop.customerName}</Text>
                  <Text variant="footnote" className="mt-0.5">{stop.address}</Text>
                </View>
                {missing.length === 0 ? <Ionicons name="checkmark-circle" size={24} color={colors.success} accessibilityLabel="Loaded" /> : null}
              </View>
              <Text variant="body" className="mt-2">{missing.length === 0 ? `${bagWord(bags.length)} in the car` : `${bags.length - missing.length} of ${bagWord(bags.length)} in the car`}</Text>
              {missing.map((b) => <Text key={b.id} variant="footnote" className="mt-1">{b.custody === "ready" ? bagName(b) : `${bagName(b)}, still in the wash`}</Text>)}
            </Card>
          ))}
          {left > 0 ? <Button title="Back to route" variant="ghost" className="mt-4" onPress={goBack} testID="load-back" /> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
