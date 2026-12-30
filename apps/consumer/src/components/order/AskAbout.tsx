import { useRouter } from "expo-router";
import { Button } from "@rapidual/ui";
import { useSwitch } from "@/lib/switches";

/** The way into help that already knows which order. Nothing until it's on. */
export function AskAbout({ orderId }: { orderId: string }) {
  const router = useRouter();
  return useSwitch("order_help") ? <Button title="Ask about this order" variant="secondary" className="mt-4" onPress={() => router.push(`/help/${orderId}`)} testID="order-ask" /> : null;
}
