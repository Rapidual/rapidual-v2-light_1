import { useState } from "react";
import { FlatList, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, EmptyState, Text, useLargeText, usePull, useScrollEnd, useTheme } from "@rapidual/ui";
import { storeStatus } from "@rapidual/shared";
import { LoadState } from "@/components/LoadState";
import { ProductTile, type TileItem } from "@/components/shop/ProductTile";
import { CART_BAR_SPACE, CartBar, ProductRow, ShopHeader, StoreMark } from "@/components/shop/ShopParts";
import { CATEGORY, PAGE, type ShopSort } from "@/data/shop";
import { ComesToday } from "@/shop/ComesToday";
import { Chip, Filters } from "@/shop/Filters";
import { Heart } from "@/shop/Heart";
import { useToday } from "@/shop/today";
import { useGoBack } from "@/hooks/useGoBack";
import { useProductSearch, useStorePage } from "@/hooks/useShop";
import { shopCartCount, useShopCart } from "@/store/shopCart";

/** One local store: when it's open, and what it sells. */
export default function Store() {
  const { store: id = "" } = useLocalSearchParams<{ store: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const { colors } = useTheme();
  const large = useLargeText();
  const end = useScrollEnd();
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sort, setSort] = useState<ShopSort>("name");
  const { state, reload, refresh, loadMore } = useStorePage(id, sort);
  const pull = usePull(refresh);
  const { found, retry } = useProductSearch(query, id, state.status === "ready");
  const hasCart = useShopCart(shopCartCount) > 0;
  const today = useToday();

  if (state.status !== "ready") {
    return (
      <SafeAreaView className="flex-1 bg-bg px-5" edges={["top"]}>
        <ShopHeader onBack={goBack} />
        {state.status === "missing"
          ? <EmptyState testID="store-missing" title="This store isn't in the shop right now" action={{ label: "See all stores", onPress: () => router.replace("/(tabs)/marketplace"), testID: "store-all" }} />
          : <LoadState status={state.status} what="this store" onRetry={reload} testID="store" shape="grid" />}
      </SafeAreaView>
    );
  }

  const { store, products, more } = state;
  const status = storeStatus(store.hours, store.closedDays);
  const all: TileItem[] = products.map((p) => ({ id: p.id, storeId: p.storeId, name: p.name, priceCents: p.priceCents, imageUrl: p.imageUrl, inStock: p.stock !== 0, stock: p.stock }));
  const shown = (found ? (found.status === "ready" ? found.data.map(({ storeName: _here, ...p }) => p) : []) : all).map((p) => ({ ...p, kind: store.category }));
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="store-screen">
      <FlatList
        // A list can't change how many go across, so large text gets its own.
        key={large ? "rows" : "grid"}
        numColumns={large ? 1 : 2}
        columnWrapperStyle={large ? undefined : { justifyContent: "space-between", marginBottom: 22 }}
        refreshControl={pull}
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: end + (hasCart ? CART_BAR_SPACE : 0) }}
        ListHeaderComponent={
          <View>
            <ShopHeader onBack={goBack}><Heart kind="store" id={store.id} name={store.name} onProblem={setProblem} /></ShopHeader>
            {problem ? <Text variant="footnote" className="text-danger mb-2" accessibilityRole="alert" testID="heart-problem">{problem}</Text> : null}
            <View className="flex-row items-center">
              {large ? null : <View className="mr-4"><StoreMark kind={store.category} size={64} /></View>}
              <View className="flex-1">
                <Text variant="title" accessibilityRole="header">{store.name}</Text>
                <Text variant="subhead" className="mt-0.5" style={{ color: status.open ? colors.primary : colors.ink2, fontWeight: "600" }} testID="store-status">{status.label}</Text>
              </View>
            </View>
            <Text variant="footnote" className="mt-3">{[CATEGORY[store.category] ?? CATEGORY.other, `${store.line1}, ${store.city}`].join(" · ")}</Text>
            <ComesToday by={today[store.id]} className="mt-3" />
            {store.about ? <Text variant="body" className="mt-3">{store.about}</Text> : null}
            {products.length > 5 ? (
              <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4 mt-4" style={{ minHeight: 52 }}>
                <Ionicons name="search" size={20} color={colors.ink3} />
                <TextInput
                  value={query} onChangeText={setQuery} placeholder={large ? "Search" : `Search ${store.name}`} placeholderTextColor={colors.ink3} accessibilityLabel={`Search ${store.name}`}
                  returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" testID="store-find"
                  style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }}
                />
              </View>
            ) : null}
            {!found && products.length > 5 ? <View className="mt-3 -mb-1"><Filters>{([["name", "A to Z"], ["low", "Price, low first"], ["high", "Price, high first"]] as const).map(([k, label]) => <Chip key={k} label={label} on={sort === k} onPress={() => setSort(k)} role="radio" testID={`store-sort-${k}`} />)}</Filters></View> : null}
            <View className="h-4" />
          </View>
        }
        renderItem={({ item, index }) => (large ? (
          <View className={`bg-surface border-x border-line ${index === 0 ? "rounded-t-2xl border-t" : "border-t"} ${index === shown.length - 1 ? "rounded-b-2xl border-b" : ""} overflow-hidden`}>
            <ProductRow id={item.id} name={item.name} priceCents={item.priceCents} imageUrl={item.imageUrl} soldOut={!item.inStock} onPress={() => router.push(`/shop/product/${item.id}`)} />
          </View>
        ) : <ProductTile item={item} testID={`product-${item.id}`} addID={`add-${item.id}`} />)}
        ListEmptyComponent={
          found && found.status !== "ready" ? <LoadState status={found.status} what="results" onRetry={retry} testID="store-find" shape="grid" rows={2} />
            : found ? <EmptyState testID="store-find-empty" title={`${store.name} doesn't have that`} action={{ label: "Show everything", onPress: () => setQuery(""), testID: "store-find-clear" }} />
              : <EmptyState testID="store-empty" title="Nothing for sale here right now" action={{ label: "See all stores", onPress: () => router.replace("/(tabs)/marketplace") }} />
        }
        onEndReached={() => { if (!found && more === "yes") loadMore(); }}
        onEndReachedThreshold={0.6}
        initialNumToRender={12}
        ListFooterComponent={!found && products.length >= PAGE && more !== "no" ? (
          more === "error"
            ? <Button title="Try again" variant="secondary" className="mt-4" onPress={loadMore} testID="store-more-retry" />
            : <LoadState status="loading" what="more" onRetry={loadMore} testID="store-more" shape="grid" rows={1} />
        ) : null}
      />
      <CartBar />
    </SafeAreaView>
  );
}
