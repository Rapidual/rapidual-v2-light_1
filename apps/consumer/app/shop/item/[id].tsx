import { AccessibilityInfo, Pressable, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, EmptyState, PriceText, Screen, Text, useTheme } from "@rapidual/ui";
import { tick } from "@/lib/haptics";
import { saveItem, useIsSaved, useSavedOn } from "@/saved/data";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { useCart } from "@/sameday/cart";
import { AddPill, ClosedNote, Disclosure, Header, StoreName, Photo, money } from "@/sameday/parts";
import { useItem, useShop } from "@/sameday/useSameDay";

export default function ItemPage() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { width } = useWindowDimensions();
  const { state, retry } = useItem(id);
  const { shop } = useShop();
  const savedOn = useSavedOn(), saved = useIsSaved(id);
  const { colors } = useTheme();
  const qty = useCart((s) => s.lines[id]?.qty ?? 0);
  if (state.status !== "ready") return <Screen><Header onBack={goBack} /><LoadState status={state.status} what="this item" onRetry={retry} testID="item" rows={4} /></Screen>;
  const item = state.data;
  if (!item) return <Screen><Header onBack={goBack} /><EmptyState testID="item-gone" title="This isn't for sale anymore" action={{ label: "See stores", onPress: () => router.replace("/(tabs)/marketplace") }} /></Screen>;
  const chain = shop.status === "ready" ? shop.data?.chains.find((c) => c.id === item.chainId) : undefined;
  const closed = shop.status === "ready" && shop.data !== null && !shop.data.open;
  return (
    <Screen scroll footer={qty > 0
      ? <View className="flex-row items-center" style={{ gap: 12 }}><AddPill item={item} testID="item-qty" plain /><View className="flex-1"><Button title="View cart" onPress={() => router.push("/shop/cart")} testID="item-cart" /></View></View>
      : <Button title={closed ? "Orders aren't open" : `Add, ${money(item.priceCents)}`} priceOrEta disabled={closed} onPress={() => useCart.getState().set(item, 1)} testID="item-add" />}>
      <Header onBack={goBack}>
        <View className="flex-1" />
        {savedOn ? (
          <Pressable onPress={() => { tick(); void saveItem(item.id, !saved).then((p) => { if (p) AccessibilityInfo.announceForAccessibility(p); }); }} accessibilityRole="button" accessibilityState={{ selected: saved }} accessibilityLabel={saved ? "Take it out of your favorites" : "Save to your favorites"} testID="item-save" className="items-center justify-center active:opacity-70" style={{ width: 44, height: 44 }}>
            <Ionicons name={saved ? "heart" : "heart-outline"} size={26} color={saved ? colors.primary : colors.ink2} />
          </Pressable>
        ) : null}
      </Header>
      <View testID="item-screen">
        <View className="items-center"><Photo url={item.image} size={Math.min(width - 40, 360)} radius={22} /></View>
        {chain ? <View className="mt-4"><StoreName name={chain.name} url={chain.logo} /></View> : null}
        <Text variant="title" accessibilityRole="header" className="mt-3">{item.name}</Text>
        {item.detail ? <Text variant="body" className="mt-1">{item.detail}</Text> : null}
        <PriceText variant="title2" className="mt-2">{money(item.priceCents)}</PriceText>
        <ClosedNote />
        <Text variant="footnote" className="mt-3">Prices can change at the store. You pay what the receipt says.</Text>
        <Disclosure className="mt-6" />
      </View>
    </Screen>
  );
}
