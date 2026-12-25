import { Pressable, type StyleProp, type ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, Text, useTheme } from "@rapidual/ui";
import { SectionHeader } from "@/components/home/SectionHeader";
import { StoreRow } from "@/components/shop/ShopParts";
import { useStores } from "@/hooks/useShop";
import { useToday } from "@/shop/today";

/** Real stores nearby, open ones first. Until the first one joins, it asks who that should be. */
export function LocalStores({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { stores } = useStores();
  const today = useToday();
  // Nothing while it loads or if it fails: Shop says so, and Home has plenty else.
  if (stores.status !== "ready") return null;
  const near = [...stores.data].sort((a, b) => Number(b.openNow) - Number(a.openNow)).slice(0, 3);
  if (near.length === 0) {
    return (
      <Card style={style} testID="home-local-soon">
        <Text variant="title2" accessibilityRole="header">Local stores, delivered the same day</Text>
        <Text variant="body" className="mt-1">We're signing up the first ones. Which one do you want?</Text>
        <Button title="Suggest a store" variant="secondary" className="mt-4" onPress={() => router.push("/suggest-store")} testID="home-suggest" />
      </Card>
    );
  }
  return (
    <Card style={style} testID="home-local">
      <SectionHeader
        title="Shop local"
        trailing={<Pressable onPress={() => router.push("/marketplace")} hitSlop={12} accessibilityRole="link" accessibilityLabel="See all stores"><Text variant="label" style={{ color: colors.primary }}>See all</Text></Pressable>}
      />
      {near.map((s) => <StoreRow key={s.id} store={s} today={today[s.id]} onPress={() => router.push(`/shop/${s.id}`)} />)}
    </Card>
  );
}
