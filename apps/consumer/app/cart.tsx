import { Redirect, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { View, ScrollView, Pressable, AccessibilityInfo } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, Card, Button, useBarEnd } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import { retailerName } from "@/data/retailers";
import { LoadState } from "@/components/LoadState";
import { cartSubtotalCents, useRetailCatalog } from "@/store/retailCatalog";
import { useCart } from "@/store/cart";
import { claimPayTap, releasePayTap } from "@/lib/checkoutAttempt";
import { presentCartPayment, type CartChargeLine } from "@/lib/payments";
import { useActivity } from "@/store/activity";
import { useGoBack } from "@/hooks/useGoBack";

export default function Cart() {
  const colors = useColors();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/marketplace");
  const barEnd = useBarEnd();
  const items = useCart((s) => s.items);
  const add = useCart((s) => s.add);
  const dec = useCart((s) => s.dec);
  const remove = useCart((s) => s.remove);
  const byId = useRetailCatalog((s) => s.byId);
  const catalog = useRetailCatalog((s) => s.status);
  const loadCatalog = useRetailCatalog((s) => s.hydrate);
  const hasItems = Object.keys(items).length > 0;
  const subtotalCents = cartSubtotalCents(items, byId);
  useEffect(() => { if (hasItems && catalog === "idle") void loadCatalog(); }, [hasItems, catalog, loadCatalog]);
  const [placed, setPlaced] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const payingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  const checkout = () => {
    if (!claimPayTap(payingRef)) return;
    if (mountedRef.current) setPayError(null);
    queueMicrotask(() => {
      if (mountedRef.current) setPaying(true);
    });
    const currentItems = useCart.getState().items;
    const lines: CartChargeLine[] = [];
    for (const [id, qty] of Object.entries(currentItems)) {
      const product = byId[id];
      if (!product) continue;
      lines.push({
        productId: product.id,
        retailerId: product.retailerId,
        name: product.name,
        qty,
        unitPriceCents: product.unitPriceCents,
      });
    }
    void (async () => {
      try {
        if (lines.length === 0) {
          if (mountedRef.current) {
            setPayError("Your cart is empty.");
            AccessibilityInfo.announceForAccessibility("Your cart is empty.");
          }
          return;
        }
        const res = await presentCartPayment(lines);
        if (!res.ok) {
          if (mountedRef.current) {
            setPayError(res.message);
            AccessibilityInfo.announceForAccessibility(res.message);
            if (res.checkoutCode === "route_invalid") goBack();
          }
          return;
        }
        useCart.getState().clear();
        if (!mountedRef.current) return;
        setPlaced(true);
        AccessibilityInfo.announceForAccessibility("Order placed");
        void useActivity.getState().hydrate();
      } finally {
        releasePayTap(payingRef);
        if (mountedRef.current) setPaying(false);
      }
    })();
  };

  // Nothing fills this cart anymore. An old link lands on the one that's used.
  if (!placed && !hasItems && !paying) return <Redirect href="/shop/cart" />;
  if (placed) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900">
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
          </View>
          <Text variant="title" className="mt-4 text-center">Order placed!</Text>
          <Text variant="label" className="mt-1 text-center">It comes with your next laundry stop.</Text>
          <Button
            title="Done"
            testID="cart-done"
            accessibilityLabel="Done"
            className="mt-6"
            onPress={() => {
              useCart.getState().clear();
              goBack();
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  const waiting = hasItems && catalog !== "ready";
  const empty = Object.keys(groups).length === 0;

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="flex-row items-center px-5 py-3">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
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
          <Button title="See stores" className="mt-5" onPress={() => router.replace("/(tabs)/marketplace")} />
        </View>
      ) : (
        <>
          <ScrollView className="flex-1 px-5" contentContainerClassName="pb-8" showsVerticalScrollIndicator={false}>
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
                          <Pressable onPress={() => { tick(); dec(l.id); }} accessibilityRole="button" accessibilityLabel={l.qty === 1 ? `Take ${p.name} out` : `One fewer ${p.name}, ${l.qty} now`} className="w-11 h-11 rounded-full bg-navy-600 border border-navy-500 items-center justify-center"><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                          <Text variant="body" className="w-7 text-center text-sm">{l.qty}</Text>
                          <Pressable onPress={() => { tick(); add(l.id); }} accessibilityRole="button" accessibilityLabel={`One more ${p.name}, ${l.qty} now`} className="w-11 h-11 rounded-full bg-primary items-center justify-center"><Ionicons name="add" size={16} color={colors.onPrimary} /></Pressable>
                        </View>
                        <Text variant="body" className="w-16 text-right text-sm">{currency((p.unitPriceCents * l.qty) / 100)}</Text>
                      </View>
                    );
                  })}
                </Card>
              </View>
            ))}

          </ScrollView>

          <View className="px-5 pt-3 bg-navy-900 border-t border-navy-700" style={{ paddingBottom: barEnd }}>
            <View className="flex-row flex-wrap items-baseline justify-between mb-3" style={{ gap: 4 }}>
              <Text variant="heading">Subtotal</Text>
              <Text variant="heading">{currency(subtotalCents / 100)}</Text>
            </View>
            {payError ? (
              <Pressable accessibilityRole="button" accessibilityLabel={payError} onPress={checkout} style={{ minHeight: 44 }} className="flex-row items-center mb-2">
                <Ionicons name="alert-circle" size={16} color={colors.danger} />
                <Text variant="caption" className="text-danger ml-1 flex-1">{payError}</Text>
              </Pressable>
            ) : null}
            <Button
              title={paying ? "Processing…" : "Pay"}
              testID="cart-pay"
              accessibilityLabel={paying ? "Processing payment" : "Pay"}
              disabled={paying}
              loading={paying}
              onPress={checkout}
            />
          </View>
        </>
      )}
    </SafeAreaView>
  );
}
