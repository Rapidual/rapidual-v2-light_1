import { Pressable, ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { Text, useLargeText } from "@rapidual/ui";
import { RunBanner } from "./LaundryRun";
import { Logo } from "./parts";
import { prefetchItems } from "./data";
import { useShop } from "./useSameDay";
import { hoursWords } from "./words";

/** The stores, one tap from Home. The laundry run comes first when there is one. Nothing until a store is ready. */
export function StoresOnHome({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const large = useLargeText();
  const { shop, run } = useShop();
  const data = shop.status === "ready" ? shop.data : null;
  if (!data || data.chains.length === 0) return null;
  return (
    <View style={style} testID="home-stores">
      <Pressable onPress={() => router.push("/(tabs)/marketplace")} accessibilityRole="link" accessibilityLabel="Same-Day Stores. See all" className="flex-row flex-wrap items-center justify-between" style={{ minHeight: 44 }}>
        <Text variant="title2" style={{ flexShrink: 1 }}>Same-Day Stores</Text><Text variant="label" className="text-primary">See all</Text>
      </Pressable>
      {run ? <RunBanner run={run} chains={data.chains} className="mt-1" /> : (
        <>
          <Text variant="footnote" className="mb-3">{hoursWords(data)}</Text>
          <ScrollView horizontal={!large} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
            {data.chains.map((c) => <Pressable key={c.id} testID={`home-store-${c.id}`} onPressIn={() => prefetchItems(c.id)} onPress={() => router.push(`/shop/${c.id}`)} accessibilityRole="button" accessibilityLabel={c.name} className="active:opacity-80"><Logo name={c.name} url={c.logo} width={large ? "100%" : 112} height={64} /></Pressable>)}
          </ScrollView>
        </>
      )}
    </View>
  );
}
