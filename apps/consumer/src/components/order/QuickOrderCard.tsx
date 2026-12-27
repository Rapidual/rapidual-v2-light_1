import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, Card, PRICE_ETA_MAX_FONT_SIZE } from "@rapidual/ui";
import { currency, pickupQuote } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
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
}: {
  bags: number;
  onBagsChange: (next: number) => void;
  /** Typical bag count from pickup history, if known. */
  suggestedBags?: number | null;
}) {
  const colors = useColors();
  const quote = pickupQuote(bags);
  const showSuggestion = !!suggestedBags && suggestedBags > 0 && suggestedBags !== bags;

  return (
    <Card elevated>
      <View className="items-center rounded-2xl bg-orange-500/10 py-3">
        <Ionicons name="shirt" size={22} color={colors.orange} />
        <Text className="text-orange-400 font-semibold mt-1">Laundry</Text>
      </View>

      <Text variant="label" className="text-center mt-4 mb-3">How many bags?</Text>
      <BagStepper bags={bags} onChange={onBagsChange} />

      {showSuggestion ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`You usually send ${suggestedBags}. Set ${suggestedBags} bags`}
          hitSlop={8}
          onPress={() => onBagsChange(suggestedBags!)}
          className="self-center flex-row items-center rounded-full bg-navy-600 px-3 py-1.5 mt-3 active:opacity-80"
        >
          <Ionicons name="sparkles" size={14} color={colors.orange400} />
          <Text variant="caption" className="ml-1.5 text-ink">
            You usually send {suggestedBags} · <Text variant="caption" style={{ color: colors.primary, fontWeight: "600" }}>Set {suggestedBags} bags</Text>
          </Text>
        </Pressable>
      ) : null}

      <View className="flex-row flex-wrap items-center justify-between rounded-xl bg-navy-600 px-4 py-3 mt-4" style={{ columnGap: 12 }}>
        <Text variant="label">Estimated cost:</Text>
        <Text className="text-success text-lg font-extrabold">{currency(quote.total)}</Text>
      </View>
      <Text variant="caption" className="text-ink-faint text-center mt-2">
        Charged after we count the bags that go out
      </Text>
    </Card>
  );
}

/** The one way to order from Home: a bar above the tabs. It takes its own space, so it never covers the page. */
export function OrderNowBar({ bags, onOrder, total, title }: { bags: number; onOrder: () => void; total?: number; /** Set while the top of Home has "Pick up now". This is then the second choice, and looks like it. */ title?: string }) {
  const colors = useColors();
  const words = title ?? "Order now", ink = title ? colors.ink : colors.onPrimary;
  const quote = pickupQuote(bags);
  // `total` is the price after a Home promo code; without one it's the ladder price.
  const price = total ?? quote.total;
  const count = `${bags} ${bags === 1 ? "bag" : "bags"}`;
  return (
    <View className="px-4 py-2 bg-surface border-t border-line">
      <Pressable
        testID="order-now"
        accessibilityRole="button"
        accessibilityLabel={`${words}, ${count}, ${currency(price)}`}
        onPress={onOrder}
        style={{ minHeight: 52, columnGap: 12, alignContent: "center" }}
        className={`flex-row flex-wrap items-center justify-between rounded-3xl px-5 py-2 active:opacity-90 ${title ? "bg-surface-2 border border-line" : "bg-primary"}`}
      >
        <Text variant="headline" style={{ color: ink }}>{words}</Text>
        <Text variant="headline" maxFontSizeMultiplier={PRICE_ETA_MAX_FONT_SIZE} style={{ color: ink, fontVariant: ["tabular-nums"] }}>{count} · {currency(price)}</Text>
      </Pressable>
    </View>
  );
}
