import { useEffect, useMemo, useRef, useState } from "react";
import { View, ScrollView, Pressable, AccessibilityInfo } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, Button } from "@rapidual/ui";
import { currency } from "@rapidual/utils";
import { useRouter } from "expo-router";
import { colors } from "@/theme/tokens";
import { productById } from "@/mock/catalog";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";
import { useCart } from "@/store/cart";
import { claimPayTap, releasePayTap } from "@/lib/checkoutAttempt";
import { presentCartPayment, type CartChargeLine } from "@/lib/payments";
import { useActivity } from "@/store/activity";
import { useLoyalty } from "@/store/loyalty";

const partnerName = (id: string) => RETAIL_PARTNERS.find((p) => p.id === id)?.name ?? "Store";

export default function Cart() {
  const router = useRouter();
  const items = useCart((s) => s.items);
  const add = useCart((s) => s.add);
  const dec = useCart((s) => s.dec);
  const remove = useCart((s) => s.remove);
  const subtotal = useCart((s) => s.subtotal)();
  const earn = useLoyalty((s) => s.earn);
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
      const p = productById(id);
      if (!p) continue;
      (byRetailer[p.retailerId] ??= []).push({ id, qty });
    }
    return byRetailer;
  }, [items]);

  const checkout = () => {
    if (!claimPayTap(payingRef)) return;
    if (mountedRef.current) setPayError(null);
    queueMicrotask(() => {
      if (mountedRef.current) setPaying(true);
    });
    const currentItems = useCart.getState().items;
    const chargedSubtotal = useCart.getState().subtotal();
    const lines: CartChargeLine[] = [];
    for (const [id, qty] of Object.entries(currentItems)) {
      const product = productById(id);
      if (!product) continue;
      lines.push({
        productId: product.id,
        retailerId: product.retailerId,
        name: product.name,
        qty,
        unitPriceCents: Math.round(product.price * 100),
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
            if (res.checkoutCode === "route_invalid") router.back();
          }
          return;
        }
        useCart.getState().clear();
        earn(Math.round(chargedSubtotal * 10), "retail order");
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

  if (placed) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900">
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
          </View>
          <Text variant="title" className="mt-4 text-center">Order placed!</Text>
          <Text variant="label" className="mt-1 text-center">It'll ride your next laundry route — no extra trip.</Text>
          <View testID="cart-pay" accessibilityState={{ disabled: false }}>
            <Button
              title="Done"
              testID="cart-done"
              accessibilityLabel="Done"
              className="mt-6"
              onPress={() => {
                useCart.getState().clear();
                router.back();
              }}
            />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const empty = Object.keys(groups).length === 0;

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="flex-row items-center px-5 py-3">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="heading" className="ml-2">Cart</Text>
      </View>

      {empty ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="cart-outline" size={40} color={colors.inkFaint} />
          <Text variant="label" className="mt-3">Your cart is empty</Text>
          <Text variant="caption" className="mt-1 text-center">Link a retailer and add items — they'll ride your laundry route.</Text>
          <Button title="Browse retailers" variant="secondary" className="mt-5" onPress={() => router.back()} />
        </View>
      ) : (
        <>
          <ScrollView className="flex-1 px-5" contentContainerClassName="pb-40" showsVerticalScrollIndicator={false}>
            {Object.entries(groups).map(([retailerId, lines]) => (
              <View key={retailerId} className="mt-4">
                <Text variant="label" className="mb-2">{partnerName(retailerId)}</Text>
                <Card>
                  {lines.map((l, i) => {
                    const p = productById(l.id)!;
                    return (
                      <View key={l.id} className={`flex-row items-center py-3 ${i > 0 ? "border-t border-navy-600/60" : ""}`}>
                        <View className="flex-1">
                          <Text variant="body" className="text-sm">{p.name}</Text>
                          <Text variant="caption" className="mt-0.5">{currency(p.price)} each</Text>
                        </View>
                        <View className="flex-row items-center mr-3">
                          <Pressable onPress={() => dec(l.id)} className="w-7 h-7 rounded-full bg-navy-600 border border-navy-500 items-center justify-center"><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                          <Text variant="body" className="w-7 text-center text-sm">{l.qty}</Text>
                          <Pressable onPress={() => add(l.id)} className="w-7 h-7 rounded-full bg-primary items-center justify-center"><Ionicons name="add" size={16} color="#FFFFFF" /></Pressable>
                        </View>
                        <Text variant="body" className="w-16 text-right text-sm">{currency(p.price * l.qty)}</Text>
                      </View>
                    );
                  })}
                </Card>
              </View>
            ))}

            <Card className="mt-5 flex-row items-start">
              <Ionicons name="repeat" size={20} color={colors.orange} />
              <Text variant="caption" className="ml-3 flex-1 leading-5">One cart across every linked store. Delivered on your next laundry route — no separate trips, no extra delivery fees.</Text>
            </Card>
          </ScrollView>

          <View className="absolute left-0 right-0 bottom-0 px-5 pb-7 pt-3 bg-navy-900 border-t border-navy-700">
            <View className="flex-row flex-wrap items-baseline justify-between mb-3" style={{ gap: 4 }}>
              <Text variant="heading">Subtotal</Text>
              <Text variant="heading">{currency(subtotal)}</Text>
            </View>
            {payError ? (
              <Pressable accessibilityRole="button" accessibilityLabel={payError} onPress={checkout} className="flex-row items-center mb-2">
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
