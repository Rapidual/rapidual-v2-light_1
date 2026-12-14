import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, Button } from "@rapidual/ui";
import { currency, pickupQuote } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { BagStepper } from "./BagStepper";

/**
 * Home-screen laundry order card, rebuilt from the original web app:
 * pick the bag count, see the estimate update live, tap Order Now.
 * Pricing comes from the same `pickupQuote` the schedule flow uses, so the
 * number here always matches the rest of the app.
 */
export function QuickOrderCard({
  bags,
  onBagsChange,
  suggestedBags,
  onOrder,
}: {
  bags: number;
  onBagsChange: (next: number) => void;
  /** Typical bag count from pickup history, if known. */
  suggestedBags?: number | null;
  onOrder: () => void;
}) {
  const quote = pickupQuote(bags);
  const showSuggestion = !!suggestedBags && suggestedBags > 0 && suggestedBags !== bags;

  return (
    <Card elevated className="mx-5 mt-4">
      <View className="items-center rounded-2xl bg-orange-500/10 py-3">
        <Ionicons name="shirt" size={22} color={colors.orange} />
        <Text className="text-orange-400 font-semibold mt-1">Laundry</Text>
      </View>

      <Text variant="label" className="text-center mt-4 mb-3">How many bags?</Text>
      <BagStepper bags={bags} onChange={onBagsChange} />

      {showSuggestion ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => onBagsChange(suggestedBags!)}
          className="self-center flex-row items-center rounded-full bg-navy-600 px-3 py-1.5 mt-3 active:opacity-80"
        >
          <Ionicons name="sparkles" size={14} color={colors.orange400} />
          <Text variant="caption" className="ml-1.5 text-ink">
            You usually send {suggestedBags} · <Text className="text-orange-400 font-semibold text-xs">Set {suggestedBags} bags</Text>
          </Text>
        </Pressable>
      ) : null}

      <View className="flex-row items-center justify-between rounded-xl bg-navy-600 px-4 py-3 mt-4">
        <Text variant="label">Estimated cost:</Text>
        <Text className="text-success text-lg font-extrabold">{currency(quote.total)}</Text>
      </View>
      <Text variant="caption" className="text-ink-faint text-center mt-2">
        Charged after we count the bags that go out
      </Text>

      <Button title="Order Now" className="mt-4" onPress={onOrder} />
    </Card>
  );
}

/** Sticky Order Now bar pinned above the tab bar, like the original web app. */
export function OrderNowBar({ bags, onOrder, total }: { bags: number; onOrder: () => void; total?: number }) {
  const quote = pickupQuote(bags);
  // `total` is the price after a Home promo code; without one it's the ladder price.
  const price = total ?? quote.total;
  return (
    <View className="absolute left-0 right-0 bottom-0 px-4 pb-3 pt-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Order now, ${bags} ${bags === 1 ? "bag" : "bags"}, ${currency(price)}`}
        onPress={onOrder}
        className="flex-row items-center rounded-2xl bg-orange-500 px-4 py-3 active:opacity-90"
      >
        <View className="w-10 h-10 rounded-xl bg-white/20 items-center justify-center">
          <Ionicons name="bag-handle" size={20} color="#FFFFFF" />
        </View>
        <View className="flex-1 ml-3">
          <Text className="text-white font-bold text-base">Order Now</Text>
          <Text className="text-white/80 text-xs">{bags} {bags === 1 ? "bag" : "bags"} · pick your pickup day next</Text>
        </View>
        <Text className="text-white font-extrabold text-xl">{currency(price)}</Text>
      </Pressable>
    </View>
  );
}
