import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Text } from "@rapidual/ui";
import { success } from "@/lib/haptics";
import type { Order } from "@/sameday/data";
import { useShop } from "@/sameday/useSameDay";
import { useSavedOn } from "./data";
import { repeatOrder } from "./repeat";

/** One tap to the cart, filled and priced as of now. The next tap orders it. */
export function OrderAgain({ order, className = "", variant = "primary" }: { order: Order; className?: string; variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const on = useSavedOn();
  const { shop, run } = useShop();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  if (!on || shop.status !== "ready" || !shop.data?.chains.length || order.state !== "confirmed") return null;
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const problem = await repeatOrder(order, run !== null);
    setBusy(false);
    setError(problem);
    if (!problem) { success(); router.push("/shop/cart"); }
  };
  return (
    <View className={className}>
      <Button title="Order again" variant={variant} loading={busy} onPress={() => void go()} testID={`again-${order.id}`} />
      {error ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert" testID="again-error">{error}</Text> : null}
    </View>
  );
}
