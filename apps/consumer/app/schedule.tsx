import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BookingFlow } from "@/components/booking/BookingFlow";

/** Full-screen booking for links that used to open the wizard. */
export default function Schedule() {
  const router = useRouter();
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <BookingFlow onClose={() => router.back()} />
    </SafeAreaView>
  );
}
