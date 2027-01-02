import { useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Card, EmptyState, Text, useLargeText, usePull, useScrollEnd, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useCart, cartCount } from "@/sameday/cart";
import { prefetchItems, type Chain } from "@/sameday/data";
import { RunBanner } from "@/sameday/LaundryRun";
import { Pharmacy } from "@/sameday/Pharmacy";
import { CART_BAR_SPACE, CartBar, Disclosure, ItemGrid, ItemTile, Logo, short } from "@/sameday/parts";
import { refreshShop, useItemSearch, useShop, useSome } from "@/sameday/useSameDay";
import { hoursWords } from "@/sameday/words";
import { useSavedItems } from "@/saved/data";

/** Shop. Real stores, bought today and brought to the door. The server decides what's here. */
export default function SameDayStores() {
  const router = useRouter();
  const large = useLargeText();
  const { colors } = useTheme();
  const end = useScrollEnd();
  const { shop, run, retry } = useShop();
  const data = shop.status === "ready" ? shop.data : null;
  const chains = data?.chains ?? [];
  const { state: some } = useSome(chains.length > 0);
  const [query, setQuery] = useState("");
  const found = useItemSearch(query);
  const typed = query.trim();
  const count = useCart(cartCount);
  const pull = usePull(refreshShop);
  // From Home's search bar: ready to type, once per tap.
  const box = useRef<TextInput>(null);
  const { search } = useLocalSearchParams<{ search?: string }>();
  useFocusEffect(useCallback(() => {
    if (!search) return;
    const soon = setTimeout(() => { box.current?.focus(); router.setParams({ search: undefined }); }, 350);
    return () => clearTimeout(soon);
  }, [search, router]));
  const byName = chains.filter((c) => typed && c.name.toLowerCase().includes(typed.toLowerCase()));

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="shop-screen">
      <ScrollView className="flex-1" refreshControl={pull} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: end + (count > 0 ? CART_BAR_SPACE : 0) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="title" accessibilityRole="header" className="pt-3">Same-Day Stores</Text>
        {data && chains.length > 0 ? (
          <View className="flex-row items-center mt-1 mb-4" testID="shop-hours">
            {large ? null : <Ionicons name={data.open ? "flash" : "time-outline"} size={15} color={colors.primary} style={{ marginRight: 5 }} />}
            <Text variant="subhead" style={{ flexShrink: 1 }}>{`${hoursWords(data)}. ${short(data.deliveryCents)} delivery.`}</Text>
          </View>
        ) : <View className="mb-4" />}

        {shop.status !== "ready" ? <LoadState status={shop.status} what="stores" onRetry={retry} testID="shop" shape="grid" rows={3} /> : chains.length === 0 ? <Soon /> : (
          <>
            <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4" style={{ minHeight: 52 }}>
              <Ionicons name="search" size={20} color={colors.ink3} />
              <TextInput
                ref={box} value={query} onChangeText={setQuery} placeholder={large ? "Search" : "Search every store"} placeholderTextColor={colors.ink3} accessibilityLabel="Search every store" returnKeyType="search"
                autoCorrect={false} clearButtonMode="while-editing" testID="store-search" style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }}
              />
            </View>
            {typed ? (
              <View className="mt-5" testID="shop-found">
                {byName.length > 0 ? <Stores chains={byName} /> : null}
                {found.state === null ? null : found.state.status !== "ready" ? <LoadState status={found.state.status} what="items" onRetry={found.retry} testID="shop-find" shape="grid" rows={2} />
                  : found.state.data.length > 0 ? <View className={byName.length > 0 ? "mt-6" : ""}><ItemGrid items={found.state.data} stores={chains} /></View>
                    : byName.length > 0 ? null : <EmptyState testID="shop-none" title={`No ${typed.length > 24 ? "matches" : typed} yet`} body="We add more every week. Try another word." action={{ label: "Clear search", onPress: () => setQuery("") }} />}
              </View>
            ) : (
              <>
                {run ? <RunBanner run={run} chains={chains} className="mt-4" /> : null}
                <Favorites className="mt-6" />
                <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Stores</Text>
                <Stores chains={chains} />
                {some.status === "ready" ? chains.map((c) => { const mine = some.data.filter((i) => i.chainId === c.id).slice(0, 10); return mine.length < 2 ? null : (
                  <View key={c.id} className="mt-7" testID={`rail-${c.id}`}>
                    <Pressable onPress={() => router.push(`/shop/${c.id}`)} accessibilityRole="link" accessibilityLabel={`${c.name}. See all`} className="flex-row items-center justify-between mb-3" style={{ minHeight: 44 }}>
                      <Text variant="title2" style={{ flexShrink: 1 }}>{c.name}</Text>
                      <Text variant="label" className="text-primary">See all</Text>
                    </Pressable>
                    {large ? <ItemGrid items={mine.slice(0, 3)} /> : (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}>
                        {mine.map((i) => <ItemTile key={i.id} item={i} width={150} />)}
                      </ScrollView>
                    )}
                  </View>
                ); }) : null}
                <Pharmacy waiting={data?.waitingForPharmacy ?? false} className="mt-7" />
              </>
            )}
            <Disclosure />
          </>
        )}
      </ScrollView>
      <CartBar inTabs />
    </SafeAreaView>
  );
}

/** What they saved, first. Nothing shows until there's one. */
function Favorites({ className }: { className: string }) {
  const items = useSavedItems();
  const large = useLargeText();
  if (items.length === 0) return null;
  return (
    <View className={className} testID="shop-favorites">
      <Text variant="title2" accessibilityRole="header" className="mb-3">Favorites</Text>
      {large ? <ItemGrid items={items.slice(0, 6)} /> : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}>
          {items.map((i) => <ItemTile key={i.id} item={i} width={150} />)}
        </ScrollView>
      )}
    </View>
  );
}

function Stores({ chains }: { chains: readonly Chain[] }) {
  const router = useRouter();
  const large = useLargeText();
  return (
    <View className={large ? "" : "flex-row flex-wrap justify-between"} style={{ rowGap: 16 }} testID="shop-stores">
      {chains.map((c) => (
        <Pressable key={c.id} testID={`store-${c.id}`} onPressIn={() => prefetchItems(c.id)} onPress={() => router.push(`/shop/${c.id}`)} accessibilityRole="button" accessibilityLabel={`${c.name}, ${c.category}, ${c.items} ${c.items === 1 ? "item" : "items"}`} className="active:opacity-80" style={{ width: large ? "100%" : "48%" }}>
          <Logo name={c.name} url={c.logo} width="100%" height={96} radius={18} />
          {c.logo ? <Text variant="headline" className="mt-2">{c.name}</Text> : null}
          <Text variant="footnote" className={c.logo ? "" : "mt-2"}>{c.category}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Before any store is ready. It says so, and leaves them somewhere useful. */
function Soon() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <Card testID="shop-soon">
      <Ionicons name="bag-handle" size={28} color={colors.primary} />
      <Text variant="title2" accessibilityRole="header" className="mt-2">No stores are open here right now</Text>
      <Text variant="body" className="mt-1">We can still pick up your laundry.</Text>
      <Pressable onPress={() => router.push("/schedule")} accessibilityRole="button" testID="shop-soon-laundry" className="mt-3" style={{ minHeight: 44, justifyContent: "center" }}><Text variant="label" className="text-primary">Book a laundry pickup</Text></Pressable>
    </Card>
  );
}
