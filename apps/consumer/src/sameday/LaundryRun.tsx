import { Pressable, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Card, Text, useLargeText, useTheme } from "@rapidual/ui";
import { tick } from "@/lib/haptics";
import type { Chain, LaundryRun } from "./data";
import { useCart } from "./cart";
import { Logo, short } from "./parts";
import { useShop } from "./useSameDay";
import { dayWord, runWords } from "./words";

/** One tap on a store goes to its shelves with the lower fee already chosen. */
function RunStores({ run, chains }: { run: LaundryRun; chains: readonly Chain[] }) {
  const router = useRouter();
  const large = useLargeText();
  const along = chains.filter((c) => run.chains.includes(c.id));
  return (
    <ScrollView horizontal={!large} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }} className="mt-3">
      {along.map((c) => (
        <Pressable key={c.id} testID={`run-${c.id}`} accessibilityRole="button" accessibilityLabel={`Add from ${c.name} to my laundry run`} onPress={() => { tick(); useCart.getState().setBundle(true); router.push(`/shop/${c.id}`); }} className="active:opacity-80">
          <Logo name={c.name} url={c.logo} width={large ? "100%" : 112} height={60} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

export function RunBanner({ run, chains, className = "" }: { run: LaundryRun; chains: readonly Chain[]; className?: string }) {
  const { colors } = useTheme();
  if (!chains.some((c) => run.chains.includes(c.id))) return null;
  return (
    <Card className={className} testID="run-banner">
      <View className="flex-row items-center">
        <Ionicons name="shirt" size={20} color={colors.primary} />
        <Text variant="headline" className="ml-2" style={{ flexShrink: 1 }}>Add to my laundry run</Text>
      </View>
      <Text variant="body" className="mt-1">{runWords(run)}</Text>
      <RunStores run={run} chains={chains} />
    </Card>
  );
}

/** On a laundry order's own screens. Only for the order the driver is coming for next, and only stores already on the way. */
export function AddToLaundryRun({ orderId, className = "" }: { orderId: string; className?: string }) {
  const { shop, run } = useShop();
  const chains = shop.status === "ready" ? shop.data?.chains ?? [] : [];
  if (!run || run.orderId !== orderId || !chains.some((c) => run.chains.includes(c.id))) return null;
  return (
    <Card className={className} testID="laundry-run">
      <Text variant="headline">Add to my laundry run</Text>
      <Text variant="body" className="mt-1">{`Your driver goes right past these ${dayWord(run.date)}. Add something for ${short(run.feeCents)} delivery, not ${short(run.usualCents)}.`}</Text>
      <RunStores run={run} chains={chains} />
    </Card>
  );
}
