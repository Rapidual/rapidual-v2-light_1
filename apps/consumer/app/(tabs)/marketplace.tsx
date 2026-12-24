import { useMemo, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, ListGroup, ListRow, Text, useLargeText, useScrollEnd, useTheme } from "@rapidual/ui";
import { PARTNER_CATEGORIES, RETAIL_PARTNERS } from "@/data/retailers";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";
import { useCart } from "@/store/cart";

/**
 * Shop. A local store shows here only once it's an approved partner with its own
 * catalog, and there are none yet, so the page says so and asks who should be
 * first. The big stores are links to their own sites.
 */
export default function Marketplace() {
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const large = useLargeText();
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const [blocked, setBlocked] = useState<string | null>(null);
  const cartCount = useCart((s) => s.count)();
  const typed = query.trim();

  const results = useMemo(
    () => RETAIL_PARTNERS.filter((p) => p.available && (cat === "All" || p.category === cat) && `${p.name} ${p.category}`.toLowerCase().includes(typed.toLowerCase())),
    [typed, cat],
  );
  const suggest = (name = "") => router.push({ pathname: "/suggest-store", params: name ? { name } : {} });
  const visit = async (id: string, name: string) => {
    setBlocked(null);
    if (!(await openRetailerSite(id))) setBlocked(name);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="shop-screen">
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd + (cartCount > 0 ? 76 : 0) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="title" accessibilityRole="header" className="pt-3 mb-4">Shop</Text>
        <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4" style={{ minHeight: 52 }}>
          <Ionicons name="search" size={20} color={colors.ink3} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={large ? "Search" : "Search stores"}
            placeholderTextColor={colors.ink3}
            accessibilityLabel="Search stores"
            returnKeyType="search"
            autoCorrect={false}
            clearButtonMode="while-editing"
            testID="store-search"
            style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }}
          />
        </View>

        {typed ? null : (
          <Card className="mt-5" testID="shop-local">
            <Ionicons name="storefront" size={28} color={colors.primary} />
            <Text variant="title2" accessibilityRole="header" className="mt-2">New local stores are coming to your area</Text>
            <Text variant="body" className="mt-1">Tell us which one you want first.</Text>
            <Button title="Suggest a store" className="mt-4" onPress={() => suggest()} testID="shop-suggest" />
          </Card>
        )}

        {typed && results.length === 0 ? (
          <EmptyState
            testID="stores-empty"
            className="mt-5"
            title={`We don't have ${typed} yet`}
            body="Want it? Ask for it, and we'll know you're waiting."
            action={{ label: large ? "Suggest it" : `Suggest ${typed.length > 20 ? "it" : typed}`, onPress: () => suggest(typed), testID: "stores-suggest" }}
            secondary={{ label: "Show all stores", onPress: () => { setQuery(""); setCat("All"); }, testID: "stores-reset" }}
          />
        ) : (
          <>
            <Text variant="title2" accessibilityRole="header" className="mt-7">Big stores</Text>
            <Text variant="subhead" className="mt-1 mb-3">Each one opens on its own site, with its own delivery.</Text>
            {typed ? null : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }} className="mb-3">
                {PARTNER_CATEGORIES.map((c) => (
                  <Pressable key={c} onPress={() => setCat(c)} accessibilityRole="button" accessibilityState={{ selected: c === cat }} style={{ minHeight: 44 }} className={`rounded-full px-4 items-center justify-center border ${c === cat ? "bg-primary border-primary" : "bg-surface border-line"}`}>
                    <Text variant="subhead" style={{ color: c === cat ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{c}</Text>
                  </Pressable>
                ))}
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

      {cartCount > 0 ? (
        <View className="absolute left-5 right-5" style={{ bottom: 16 }}>
          <Button title={`View cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`} onPress={() => router.push("/cart")} testID="shop-cart" />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
