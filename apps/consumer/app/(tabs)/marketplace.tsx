import { useCallback, useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Button, Card, EmptyState, ListGroup, ListRow, Text, useLargeText, usePull, useScrollEnd, useTheme } from "@rapidual/ui";
import { refreshBigStores, useBigStores } from "@/data/bigStores";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";
import { LoadState } from "@/components/LoadState";
import { ProductGrid } from "@/components/shop/ProductTile";
import { CART_BAR_SPACE, CartBar, StoreRow } from "@/components/shop/ShopParts";
import { CATEGORY } from "@/data/shop";
import { Chip, Filters } from "@/shop/Filters";
import { useProductSearch, useStores } from "@/hooks/useShop";
import { useShopPlus } from "@/shop/plus";
import { Finds } from "@/shop/Finds";
import { RecentSearches } from "@/shop/RecentSearches";
import { useRecent } from "@/shop/recent";
import { ShopRails } from "@/shop/Rails";
import { StoreRail } from "@/shop/StoreRail";
import { useNoteSearch, useToday } from "@/shop/today";
import { useCart } from "@/store/cart";
import { shopCartCount, useShopCart } from "@/store/shopCart";

/**
 * Shop. Local stores come first: approved partners with their own catalog, sent
 * by the server only while the marketplace is on. With none, the page says so and
 * asks who should be first. Approved big stores are links to their own sites.
 */
export default function Marketplace() {
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const large = useLargeText();
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const [looking, setLooking] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const cartCount = useCart((s) => s.count)();
  const shopCount = useShopCart(shopCartCount);
  const typed = query.trim();
  // From Home's search bar: ready to type, once per tap.
  const box = useRef<TextInput>(null);
  const { search } = useLocalSearchParams<{ search?: string }>();
  useFocusEffect(useCallback(() => {
    if (!search) return;
    const soon = setTimeout(() => { box.current?.focus(); router.setParams({ search: undefined }); }, 350);
    return () => clearTimeout(soon);
  }, [search, router]));
  const plus = useShopPlus();
  const today = useToday();
  const { stores, reload, refresh } = useStores();
  const pull = usePull(async () => { await Promise.all([refresh(), refreshBigStores()]); });
  const [openOnly, setOpenOnly] = useState(false);
  const local = stores.status === "ready" ? stores.data : [];
  const { found, retry } = useProductSearch(query, null, local.length > 0);
  const someClosed = local.some((s) => s.openNow) && local.some((s) => !s.openNow);
  const [kind, setKind] = useState("all");
  const kinds = [...new Set(local.map((s) => (s.category in CATEGORY ? s.category : "other")))].sort((a, b) => CATEGORY[a]!.localeCompare(CATEGORY[b]!));
  // A store can close for good while a filter is on. Then there's nothing left to filter by.
  const only = kinds.length > 1 && kinds.includes(kind) ? kind : "all";
  const localShown = local.filter((s) => typed
    ? `${s.name} ${CATEGORY[s.category] ?? ""}`.toLowerCase().includes(typed.toLowerCase())
    : (!openOnly || !someClosed || s.openNow) && (only === "all" || (s.category in CATEGORY ? s.category : "other") === only));

  // Names we may use, once each store says yes. Until then, this page is only local stores.
  const big = useBigStores();
  const categories = ["All", ...new Set(big.map((p) => p.category))];
  const results = big.filter((p) => (cat === "All" || p.category === cat) && `${p.name} ${p.category}`.toLowerCase().includes(typed.toLowerCase()));
  useNoteSearch(typed, found?.status === "ready" ? found.data.length + localShown.length : null);
  const suggest = (name = "") => router.push({ pathname: "/suggest-store", params: name ? { name } : {} });
  const visit = async (id: string, name: string) => {
    setBlocked(null);
    if (!(await openRetailerSite(id))) setBlocked(name);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="shop-screen">
      <ScrollView className="flex-1" refreshControl={pull} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd + (cartCount + shopCount > 0 ? CART_BAR_SPACE : 0) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="title" accessibilityRole="header" className="pt-3 mb-4">Shop</Text>
        <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4" style={{ minHeight: 52 }}>
          <Ionicons name="search" size={20} color={colors.ink3} />
          <TextInput
            ref={box}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setLooking(true)}
            onBlur={() => setLooking(false)}
            onSubmitEditing={() => useRecent.getState().add(typed)}
            placeholder={large ? "Search" : local.length > 0 ? "Search stores and products" : "Search stores"}
            placeholderTextColor={colors.ink3}
            accessibilityLabel={local.length > 0 ? "Search stores and products" : "Search stores"}
            returnKeyType="search"
            autoCorrect={false}
            clearButtonMode="while-editing"
            testID="store-search"
            style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }}
          />
        </View>

        {looking && !typed ? <RecentSearches onPick={setQuery} /> : null}
        {plus && !typed && local.length > 0 ? <><StoreRail stores={local} today={today} /><Finds stores={local} today={today} /><ShopRails stores={local} /></> : null}
        {localShown.length > 0 || (!typed && local.length > 0) ? (
          <View testID="shop-local-stores">
            <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">{local.some((s) => s.miles !== null) ? "Near you" : "Local stores"}</Text>
            {typed ? null : <Filters>
              {someClosed ? <Chip label="Open now" on={openOnly} onPress={() => setOpenOnly(!openOnly)} role="switch" say="Only show open stores" testID="shop-open-only" /> : null}
              {kinds.length > 1 ? [{ key: "all", label: "All" }, ...kinds.map((k) => ({ key: k, label: CATEGORY[k]! }))].map((k) => <Chip key={k.key} label={k.label} on={k.key === only} onPress={() => setKind(k.key)} role="radio" testID={`shop-kind-${k.key}`} />) : null}
            </Filters>}
            {localShown.length === 0 ? <EmptyState testID="shop-kind-empty" title="None of these are open now" action={{ label: "Show closed stores", onPress: () => setOpenOnly(false) }} /> : <ListGroup>{localShown.map((s) => <StoreRow key={s.id} store={s} today={today[s.id]} onPress={() => router.push(`/shop/${s.id}`)} />)}</ListGroup>}
          </View>
        ) : null}
        {found && found.status !== "ready" ? <LoadState status={found.status} what="products" onRetry={retry} testID="shop-find" shape="grid" rows={2} /> : null}
        {found?.status === "ready" && found.data.length > 0 ? (
          <View testID="shop-found">
            <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Products</Text>
            <ProductGrid items={found.data.map((p) => ({ ...p, kind: local.find((s) => s.id === p.storeId)?.category }))} />
          </View>
        ) : null}
        {/* The same height as what replaces it, so the big stores don't drop when it arrives. */}
        {!typed && stores.status === "loading" ? <View className="mt-6" style={{ minHeight: 228 }}><LoadState status="loading" what="local stores" onRetry={reload} testID="shop-local" /></View> : null}
        {!typed && stores.status === "error" ? <View className="mt-5"><LoadState status="error" what="local stores" onRetry={reload} testID="shop-local" /></View> : null}
        {typed || stores.status !== "ready" || local.length > 0 ? null : (
          <Card className="mt-5" testID="shop-local">
            <Ionicons name="storefront" size={28} color={colors.primary} />
            <Text variant="title2" accessibilityRole="header" className="mt-2">New local stores are coming to your area</Text>
            <Text variant="body" className="mt-1">Tell us which one you want first.</Text>
            <Button title="Suggest a store" className="mt-4" onPress={() => suggest()} testID="shop-suggest" />
          </Card>
        )}
        {!typed && local.length > 0 ? <Button title="Suggest a store" variant="secondary" className="mt-4" onPress={() => suggest()} testID="shop-suggest" /> : null}

        {typed && results.length === 0 ? (localShown.length > 0 || (found && (found.status !== "ready" || found.data.length > 0)) ? null :
          <EmptyState
            testID="stores-empty"
            className="mt-5"
            title={`We don't have ${typed} yet`}
            body="Want it? Ask for it, and we'll know you're waiting."
            action={{ label: large ? "Suggest it" : `Suggest ${typed.length > 20 ? "it" : typed}`, onPress: () => suggest(typed), testID: "stores-suggest" }}
            secondary={{ label: "Clear search", onPress: () => { setQuery(""); setCat("All"); }, testID: "stores-reset" }}
          />
        ) : big.length === 0 ? null : (
          <>
            <Text variant="title2" accessibilityRole="header" className="mt-7">Big stores</Text>
            <Text variant="subhead" className="mt-1 mb-3">Each one opens on its own site, with its own delivery.</Text>
            {typed || categories.length < 3 ? null : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }} className="mb-3">
                {categories.map((c) => <Chip key={c} label={c} on={c === cat} onPress={() => setCat(c)} role="radio" testID={`stores-kind-${c}`} />)}
              </ScrollView>
            )}
            {blocked ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="store-blocked">{`${blocked}'s site didn't open. Try again.`}</Text> : null}
            <ListGroup>
              {results.map((p) => (
                <ListRow
                  key={p.id}
                  testID={`store-${p.id}`}
                  role="link"
                  title={p.name}
                  detail={p.category}
                  label={p.name}
                  hint={retailerSiteHint(p.id)}
                  trailing={<Ionicons name="open-outline" size={18} color={colors.ink3} />}
                  onPress={() => void visit(p.id, p.name)}
                />
              ))}
            </ListGroup>
          </>
        )}
      </ScrollView>

      {shopCount > 0 ? <CartBar inTabs /> : cartCount > 0 ? (
        <View className="absolute left-5 right-5" style={{ bottom: 16 }}>
          <Button title={`View cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`} onPress={() => router.push("/cart")} testID="shop-cart" />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
