import { useEffect, useMemo, useState } from "react";
import { View, ScrollView, Pressable, AccessibilityInfo } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, Button } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { retailerName } from "@/data/retailers";
import { LoadState } from "@/components/LoadState";
import { cartSubtotalCents, useRetailCatalog } from "@/store/retailCatalog";
import { useCart } from "@/store/cart";
import { presentCartPayment, type CartChargeLine } from "@/lib/payments";
import { useActivity } from "@/store/activity";

export default function Cart() {
  const router = useRouter();
  const items = useCart((s) => s.items);
  const add = useCart((s) => s.add);
  const dec = useCart((s) => s.dec);
  const remove = useCart((s) => s.remove);
  const clear = useCart((s) => s.clear);
  const byId = useRetailCatalog((s) => s.byId);
  const catalog = useRetailCatalog((s) => s.status);
  const loadCatalog = useRetailCatalog((s) => s.hydrate);
  const hasItems = Object.keys(items).length > 0;
  const subtotalCents = cartSubtotalCents(items, byId);
  useEffect(() => { if (hasItems && catalog === "idle") void loadCatalog(); }, [hasItems, catalog, loadCatalog]);
  const [placed, setPlaced] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  // group line items by retailer
  const groups = useMemo(() => {
    const byRetailer: Record<string, { id: string; qty: number }[]> = {};
    for (const [id, qty] of Object.entries(items)) {
      const p = byId[id];
      if (!p) continue;
      (byRetailer[p.retailerId] ??= []).push({ id, qty });
    }
    return byRetailer;
  }, [items, byId]);

  const checkout = async () => {
    setPaying(true);
    setPayError(null);
    const lines: CartChargeLine[] = Object.entries(items).flatMap(([id, qty]) => {
      const p = byId[id];
      return p ? [{ productId: p.id, retailerId: p.retailerId, name: p.name, qty, unitPriceCents: p.unitPriceCents }] : [];
    });
    const res = await presentCartPayment(lines);
    setPaying(false);
    if (!res.ok) {
      setPayError(res.message);
      AccessibilityInfo.announceForAccessibility(res.message);
      return;
    }
    clear();
    setPlaced(true);
    void useActivity.getState().hydrate(); // pull the new order into the feed
    setTimeout(() => router.back(), 1200);
  };

  if (placed) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900">
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
          </View>
          <Text variant="title" className="mt-4 text-center">Order placed!</Text>
          <Text variant="label" className="mt-1 text-center">It'll ride your next laundry route — no extra trip.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const waiting = hasItems && catalog !== "ready";
  const empty = Object.keys(groups).length === 0;

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="flex-row items-center px-5 py-3">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="heading" className="ml-2">Cart</Text>
      </View>

      {waiting ? (
        <View className="px-5">
          <LoadState status={catalog === "error" ? "error" : "loading"} what="your cart" testID="cart" onRetry={() => void loadCatalog()} />
        </View>
      ) : empty ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="cart-outline" size={40} color={colors.inkFaint} />
          <Text variant="label" className="mt-3">Your cart is empty</Text>
          <Text variant="caption" className="mt-1 text-center">Tap a store to shop on its own site.</Text>
          <Button title="Browse retailers" variant="secondary" className="mt-5" onPress={() => router.back()} />
        </View>
      ) : (
        <>
          <ScrollView className="flex-1 px-5" contentContainerClassName="pb-40" showsVerticalScrollIndicator={false}>
            {Object.entries(groups).map(([retailerId, lines]) => (
              <View key={retailerId} className="mt-4">
                <Text variant="label" className="mb-2">{retailerName(retailerId) ?? "Store"}</Text>
                <Card>
                  {lines.map((l, i) => {
                    const p = byId[l.id];
                    if (!p) return null;
                    return (
                      <View key={l.id} className={`flex-row items-center py-3 ${i > 0 ? "border-t border-navy-600/60" : ""}`}>
                        <View className="flex-1">
                          <Text variant="body" className="text-sm">{p.name}</Text>
                          <Text variant="caption" className="mt-0.5">{currency(p.unitPriceCents / 100)} each</Text>
                        </View>
                        <View className="flex-row items-center mr-3">
                          <Pressable onPress={() => dec(l.id)} className="w-7 h-7 rounded-full bg-navy-600 border border-navy-500 items-center justify-center"><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                          <Text variant="body" className="w-7 text-center text-sm">{l.qty}</Text>
                          <Pressable onPress={() => add(l.id)} className="w-7 h-7 rounded-full bg-primary items-center justify-center"><Ionicons name="add" size={16} color="#FFFFFF" /></Pressable>
                        </View>
                        <Text variant="body" className="w-16 text-right text-sm">{currency((p.unitPriceCents * l.qty) / 100)}</Text>
                      </View>
                    );
                  })}
                </Card>
              </View>
            ))}

          </ScrollView>

          <View className="absolute left-0 right-0 bottom-0 px-5 pb-7 pt-3 bg-navy-900 border-t border-navy-700">
            <View className="flex-row flex-wrap items-baseline justify-between mb-3" style={{ gap: 4 }}>
              <Text variant="heading">Subtotal</Text>
              <Text variant="heading">{currency(subtotalCents / 100)}</Text>
            </View>
            {payError ? (
              <View accessibilityRole="alert" className="flex-row items-center mb-2">
                <Ionicons name="alert-circle" size={16} color={colors.danger} />
                <Text variant="caption" className="text-danger ml-1 flex-1">{payError}</Text>
              </View>
            ) : null}
            <Button title={paying ? "Processing…" : "Pay"} testID="cart-pay" accessibilityLabel="Pay" disabled={paying} loading={paying} onPress={checkout} />
          </View>
        </>
      )}
    </SafeAreaView>
  );
}
