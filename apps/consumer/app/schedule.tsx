import { useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BookingFlow } from "@/components/booking/BookingFlow";
import { parseBagCount, promoParam } from "@/lib/scheduleParams";
import { useGoBack } from "@/hooks/useGoBack";

/** Full-screen booking for links that used to open the wizard. */
export default function Schedule() {
  const goBack = useGoBack("/(tabs)");
  const params = useLocalSearchParams<{ bags?: string | string[]; promo?: string | string[]; like?: string | string[] }>();
  const bags = parseBagCount(params.bags);
  const promo = promoParam(params.promo);
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <BookingFlow onClose={goBack} initialBags={bags} promoCode={promo} like={promoParam(params.like)} />
    </SafeAreaView>
  );
}
