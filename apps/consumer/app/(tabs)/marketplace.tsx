import { useMemo, useState } from "react";
import { View, ScrollView, Pressable, TextInput } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, Card, useScrollEnd, EmptyState } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { RETAIL_PARTNERS, PARTNER_CATEGORIES } from "@/data/retailers";
import { useCart } from "@/store/cart";
import { openRetailerSite, retailerSiteHint } from "@/lib/retailerSites";

export default function Marketplace() {
  const colors = useColors();
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const cartCount = useCart((s) => s.count)();

  const results = useMemo(
    () => RETAIL_PARTNERS.filter(
      (p) =>
        p.available &&
        (cat === "All" || p.category === cat) &&
        (query.trim() === "" || `${p.name} ${p.category}`.toLowerCase().includes(query.trim().toLowerCase())),
    ),
    [query, cat],
  );

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: scrollEnd }} showsVerticalScrollIndicator={false}>
      <View className="flex-row items-center justify-between pt-2">
        <Text variant="title">Shop</Text>
        {cartCount > 0 ? (
        <Pressable onPress={() => router.push("/cart")} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Cart, ${cartCount} items`}>
          <Ionicons name="cart" size={24} color={colors.ink} />
            <View className="absolute -top-2 -right-2 min-w-5 h-5 px-1 rounded-full bg-primary items-center justify-center">
              <Text className="text-white text-[10px] font-bold">{cartCount}</Text>
            </View>
        </Pressable>
        ) : null}
      </View>
      <Text variant="label" className="mt-1 mb-4">Each store opens on its own site, with its own delivery.</Text>

      <View className="flex-row items-center rounded-2xl bg-navy-700 border border-navy-600/60 px-4 py-3">
        <Ionicons name="search" size={18} color={colors.inkFaint} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search stores"
          placeholderTextColor={colors.inkFaint}
          style={{ flex: 1, marginLeft: 10, color: colors.ink, fontSize: 15 }}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-4 -mx-5 px-5">
        {PARTNER_CATEGORIES.map((c) => (
          <Pressable
            key={c}
            onPress={() => setCat(c)}
            className={`rounded-full px-4 py-2 mr-2 ${c === cat ? "bg-primary" : "bg-navy-700 border border-navy-600/60"}`}
          >
            <Text className={c === cat ? "text-white font-semibold" : "text-ink-muted"}>{c}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <Text variant="heading" className="mt-6 mb-3">Stores</Text>
      {results.length === 0 ? (
        <EmptyState testID="stores-empty" title="No stores match that" action={{ label: "Show all stores", onPress: () => { setQuery(""); setCat("All"); }, testID: "stores-reset" }} />
      ) : null}
      {results.map((p) => (
        <Pressable key={p.id} onPress={() => void openRetailerSite(p.id)} accessibilityRole="button" accessibilityLabel={p.name} accessibilityHint={retailerSiteHint(p.id)} className="active:opacity-90">
          <Card className="mb-3 flex-row items-center">
            <View className="w-12 h-12 rounded-2xl items-center justify-center" style={{ backgroundColor: p.accent + "22" }}>
              <Text className="font-extrabold" style={{ color: p.accent }}>{p.short}</Text>
            </View>
            <View className="flex-1 ml-3">
              <Text variant="heading" className="text-base">{p.name}</Text>
              <Text variant="caption" className="mt-1">{p.category}</Text>
            </View>
            <Text variant="caption" className="text-primary font-bold">Shop</Text>
            <Ionicons name="open-outline" size={14} color={colors.orange} style={{ marginLeft: 4 }} />
          </Card>
        </Pressable>
      ))}

      {/* Not open yet */}
      <Text variant="heading" className="mt-4 mb-3">Coming soon</Text>
      <View className="flex-row gap-2 flex-wrap">
        {RETAIL_PARTNERS.filter((p) => !p.available).map((p) => (
          <View key={p.id} className="flex-row items-center rounded-full bg-navy-600 px-3 py-2">
            <Text className="font-extrabold text-xs mr-1.5" style={{ color: p.accent }}>{p.short}</Text>
            <Text variant="caption" className="text-ink-muted font-medium">{p.name}</Text>
          </View>
        ))}
      </View>
      </ScrollView>

      {/* Sticky cart pill */}
      {cartCount > 0 ? (
        <Pressable
          onPress={() => router.push("/cart")}
          className="absolute bottom-5 left-5 right-5 flex-row items-center justify-between rounded-full bg-[#17181C] px-5 py-4 active:opacity-90"
        >
          <View className="w-6 h-6 rounded-full bg-primary items-center justify-center">
            <Text className="text-white text-xs font-bold">{cartCount}</Text>
          </View>
          <Text className="text-white font-bold text-base">View cart</Text>
          <View className="w-6" />
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
}
