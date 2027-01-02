import { useState } from "react";
import { TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { EmptyState, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { Chip, Filters } from "@/components/Filters";
import { useGoBack } from "@/hooks/useGoBack";
import { useCart, cartCount } from "@/sameday/cart";
import { Pharmacy } from "@/sameday/Pharmacy";
import { CART_BAR_SPACE, CartBar, ClosedNote, CostcoNote, Disclosure, Header, ItemGrid, Logo, useAFew } from "@/sameday/parts";
import { useItems, useShop } from "@/sameday/useSameDay";
import { hoursWords, runWords } from "@/sameday/words";

/** One retailer's shelves. */
export default function ChainPage() {
  const { chain: id = "" } = useLocalSearchParams<{ chain: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const large = useLargeText();
  const { colors } = useTheme();
  const { shop, run, retry } = useShop();
  const { state: items, retry: again } = useItems(id);
  const [query, setQuery] = useState(""), [kind, setKind] = useState("All");
  const count = useCart(cartCount), bundle = useCart((s) => s.bundle);
  const all = items.status === "ready" ? items.data : [], typed = query.trim().toLowerCase();
  const kinds = ["All", ...new Set(all.map((i) => i.category))];
  const shown = all.filter((i) => (kind === "All" || !kinds.includes(kind) || i.category === kind) && `${i.name} ${i.detail ?? ""}`.toLowerCase().includes(typed));
  const { few, more } = useAFew(shown, `${kind} ${typed}`);
  if (shop.status !== "ready") return <Screen><Header onBack={goBack} /><LoadState status={shop.status} what="this store" onRetry={retry} testID="store" shape="grid" rows={3} /></Screen>;
  const chain = shop.data?.chains.find((c) => c.id === id);
  if (!chain || !shop.data) return <Screen><Header onBack={goBack} /><EmptyState testID="store-gone" title="This store isn't open here now" action={{ label: "See stores", onPress: () => router.replace("/(tabs)/marketplace") }} /></Screen>;
  const along = bundle && run?.chains.includes(id) ? run : null;
  return (
    <View className="flex-1 bg-bg">
      <Screen scroll onNearEnd={more}>
        <Header onBack={goBack} />
        <View testID="store-screen" style={{ paddingBottom: count > 0 ? CART_BAR_SPACE : 0 }}>
          <View className={large ? "" : "flex-row items-center"} style={{ gap: 14 }}>
            {chain.logo ? <Logo name={chain.name} url={chain.logo} width={112} height={72} radius={18} testID="store-logo" /> : null}
            <View style={{ flexShrink: 1 }}>
              <Text variant="title" accessibilityRole="header">{chain.name}</Text>
              <Text variant="footnote" className="mt-0.5">{along ? "On your laundry run" : hoursWords(shop.data)}</Text>
            </View>
          </View>
          {along ? <Text variant="body" className="mt-3">{runWords(along)}</Text> : <ClosedNote />}
          {id === "costco" ? <CostcoNote /> : null}
          {all.length > 6 ? (
            <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4 mt-4" style={{ minHeight: 52 }}>
              <Ionicons name="search" size={20} color={colors.ink3} />
              <TextInput value={query} onChangeText={setQuery} placeholder={large ? "Search" : `Search ${chain.name}`} placeholderTextColor={colors.ink3} accessibilityLabel={`Search ${chain.name}`} returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" testID="chain-search" style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }} />
            </View>
          ) : null}
          <View className="mt-4">
            {kinds.length > 2 ? <Filters>{kinds.map((k) => <Chip key={k} label={k} on={k === kind} onPress={() => setKind(k)} role="radio" testID={`kind-${k}`} />)}</Filters> : null}
            {items.status !== "ready" ? <LoadState status={items.status} what="this store" onRetry={again} testID="items" shape="grid" rows={3} />
              : shown.length === 0 ? <EmptyState testID="items-none" title={typed ? "Nothing here by that name" : "Nothing here right now"} action={typed ? { label: "Clear search", onPress: () => setQuery("") } : { label: "See other stores", onPress: goBack }} />
                : <ItemGrid items={few} />}
          </View>
          {id === "cvs" ? <Pharmacy waiting={shop.data.waitingForPharmacy} className="mt-7" /> : null}
          <Disclosure />
        </View>
      </Screen>
      <CartBar />
    </View>
  );
}
