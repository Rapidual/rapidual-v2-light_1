import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BookingFlow } from "@/components/booking/BookingFlow";
import { applicablePromo, parseBagCount } from "@/lib/scheduleParams";

/** Full-screen booking for links that used to open the wizard. */
export default function Schedule() {
  const router = useRouter();
  const params = useLocalSearchParams<{ bags?: string | string[]; promo?: string | string[] }>();
  const bags = parseBagCount(params.bags);
  const promo = applicablePromo(params.promo, bags ?? 1);
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <BookingFlow onClose={() => router.back()} initialBags={bags} promoCode={promo} />
    </SafeAreaView>
  );
}
