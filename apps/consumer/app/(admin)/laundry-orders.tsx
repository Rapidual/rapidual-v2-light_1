import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { whenLabel, dayLabel } from "@rapidual/shared";
import { Card, EmptyState, Input, Text, useLargeText, useScrollEnd, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchOrders, orderNumber, PAGE, type OrderList, type OrderRow } from "@/admin/data";
import { money, payment, stageOf } from "@/admin/orderWords";
import { BackTitle, Segments } from "@/admin/parts";

const LISTS: readonly { id: OrderList; label: string }[] = [{ id: "open", label: "Open" }, { id: "unpaid", label: "Unpaid" }, { id: "reports", label: "Reported" }, { id: "all", label: "All" }];
const NONE: Record<OrderList, string> = { open: "No open orders", unpaid: "Everyone has paid", reports: "No open reports", all: "No laundry orders yet" };
const TYPING_MS = 350;

/** Admin: every laundry order, found by name, phone, or order number. */
export default function LaundryOrders() {
  const goBack = useGoBack("/(admin)/admin-account");
  const router = useRouter();
  const { colors } = useTheme();
  const scrollEnd = useScrollEnd();
  const [show, setShow] = useState<OrderList>("open");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<{ status: "loading" | "error" | "ready"; list: OrderRow[]; more: boolean }>({ status: "loading", list: [], more: false });
  const [busy, setBusy] = useState<"refresh" | "more" | null>(null);
  const request = useRef(0);
  useEffect(() => { const timer = setTimeout(() => setSearch(typed.trim()), TYPING_MS); return () => clearTimeout(timer); }, [typed]);

  const load = useCallback(async () => {
    const mine = ++request.current;
    // Someone with a name in hand wants that person, whatever state their order is in.
    const list = await fetchOrders(search, search ? "all" : show, null);
    if (mine !== request.current) return;
    setState((was) => (list ? { status: "ready", list, more: list.length === PAGE } : was.status === "ready" && was.list.length > 0 ? was : { status: "error", list: [], more: false }));
  }, [search, show]);
  useEffect(() => { setState({ status: "loading", list: [], more: false }); }, [search, show]);
  useFocusEffect(useCallback(() => { void load(); return () => { request.current += 1; }; }, [load]));

  const more = async () => {
    const last = state.list.at(-1);
    if (!state.more || busy || !last) return;
    setBusy("more");
    const mine = request.current;
    const next = await fetchOrders(search, search ? "all" : show, last.createdAt);
    setBusy(null);
    if (!next || mine !== request.current) return;
    const seen = new Set(state.list.map((o) => o.id));
    setState((s) => ({ ...s, list: [...s.list, ...next.filter((o) => !seen.has(o.id))], more: next.length === PAGE }));
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      <FlatList
        testID="laundry-orders"
        data={state.list}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReached={() => void more()}
        onEndReachedThreshold={0.6}
        refreshControl={<RefreshControl refreshing={busy === "refresh"} tintColor={colors.primary} onRefresh={() => { setBusy("refresh"); void load().then(() => setBusy(null)); }} />}
        ListHeaderComponent={
          <>
            <BackTitle title="Laundry orders" onBack={goBack} />
            <Input accessibilityLabel="Find an order" placeholder="Name, phone, or order number" value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" testID="orders-search" />
            {search ? null : <Segments label="Which orders" options={LISTS} value={show} onChange={setShow} />}
          </>
        }
        ListEmptyComponent={state.status !== "ready" ? <LoadState status={state.status} what="orders" testID="orders" onRetry={() => { setState({ status: "loading", list: [], more: false }); void load(); }} />
          : <EmptyState testID="orders-none" icon={<Ionicons name="search-outline" size={32} color={colors.ink3} />} title={search ? "No match" : NONE[show]} body={search ? "Try their last name, or the last 4 digits of their phone." : undefined} action={search ? { label: "Clear", onPress: () => setTyped("") } : { label: "Check again", onPress: () => void load() }} />}
        ListFooterComponent={busy === "more" ? <ActivityIndicator className="py-4" color={colors.primary} accessibilityLabel="Loading more" /> : null}
        renderItem={({ item }) => <OrderCard order={item} onPress={() => router.push(`/laundry-order/${item.id}`)} />}
      />
    </SafeAreaView>
  );
}

function OrderCard({ order: o, onPress }: { order: OrderRow; onPress: () => void }) {
  const large = useLargeText();
  const pay = payment(o);
  const name = o.customer ?? "Deleted account";
  const line = [stageOf(o.stage), o.scheduledFor ? `Pickup ${dayLabel(o.scheduledFor)}` : `Booked ${whenLabel(o.createdAt)}`, o.city].filter(Boolean).join(" · ");
  const amount = o.counted && o.amountCents !== null ? money(o.amountCents) : null;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={`order-${o.id}`} accessibilityLabel={[name, `order ${orderNumber(o.id)}`, line, amount, pay.text, o.openReports > 0 ? "reported a problem" : null].filter(Boolean).join(", ")} className="mb-3 active:opacity-80">
      <Card>
        <View className={large ? "" : "flex-row justify-between"} style={{ gap: 8 }}>
          <Text variant="headline" className={large ? "" : "flex-1"}>{name}</Text>
          <Text variant="subhead">{orderNumber(o.id)}</Text>
        </View>
        <Text variant="footnote" className="mt-1">{line}</Text>
        <View className="flex-row flex-wrap items-center mt-2" style={{ columnGap: 12, rowGap: 4 }}>
          <Text variant="subhead" className={pay.bad ? "text-danger" : "text-ink"}>{[amount, pay.text].filter(Boolean).join(", ")}</Text>
          {o.refundedCents > 0 ? <Text variant="footnote">{money(o.refundedCents)} refunded</Text> : null}
          {o.openReports > 0 ? <Text variant="footnote" className="text-danger">Reported a problem</Text> : null}
          {o.driver ? <Text variant="footnote">{o.driver}</Text> : null}
        </View>
      </Card>
    </Pressable>
  );
}
