import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card, Button, EmptyState } from "@rapidual/ui";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useColors } from "@/theme/tokens";
import { laundryTrackPath, resolveOrderDestination, type OrderDestination } from "@/lib/orders";
import { useGoBack } from "@/hooks/useGoBack";

const RETAIL_LABEL: Record<string, string> = {
  pending_payment: "Payment pending",
  paid: "Paid",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  canceled: "Canceled",
};

type ViewState =
  | { phase: "loading" }
  | { phase: "retail"; status: string }
  | { phase: "missing" }
  | { phase: "error"; message: string };

export default function OrderLink() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/activity");
  const router = useRouter();
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const id = typeof orderId === "string" ? orderId : "";
  const [state, setState] = useState<ViewState>({ phase: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ phase: "loading" });
    void resolveOrderDestination(id).then((found: OrderDestination) => {
      if (cancelled) return;
      if (found.kind === "laundry") {
        router.replace(laundryTrackPath(id));
        return;
      }
      if (found.kind === "retail") setState({ phase: "retail", status: found.status });
      else if (found.kind === "error") setState({ phase: "error", message: found.message });
      else setState({ phase: "missing" });
    });
    return () => {
      cancelled = true;
    };
  }, [id, router]);

  return (
    <Screen>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          testID="order-back"
          hitSlop={12}
          className="mr-3"
        >
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title">Order</Text>
      </View>

      {state.phase === "loading" ? (
        <Card testID="order-loading" accessibilityLabel="Opening your order">
          <Text variant="heading">Opening your order…</Text>
        </Card>
      ) : null}

      {state.phase === "retail" ? (
        <Card testID="order-status">
          <Text variant="label">Marketplace order</Text>
          <Text variant="title" className="mt-2">
            {RETAIL_LABEL[state.status] ?? "Update"}
          </Text>
          <Button title="Report a problem" variant="secondary" className="mt-5" onPress={() => router.push(`/report/${id}`)} testID="order-report" />
        </Card>
      ) : null}

      {state.phase === "missing" ? (
        <EmptyState
          testID="order-empty"
          icon={<Ionicons name="receipt-outline" size={32} color={colors.ink3} />}
          title="This order isn't on your account."
          body="It may have been canceled, or it belongs to a different sign-in."
          action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity"), testID: "order-all" }}
        />
      ) : null}

      {state.phase === "error" ? (
        <Card testID="order-error" accessibilityRole="alert" accessibilityLabel={state.message}>
          <Text variant="heading">{state.message}</Text>
          <Button
            title="Try again"
            className="mt-4"
            testID="order-retry"
            accessibilityLabel="Try again"
            onPress={() => {
              setState({ phase: "loading" });
              void resolveOrderDestination(id).then((found) => {
                if (found.kind === "laundry") router.replace(laundryTrackPath(id));
                else if (found.kind === "retail") setState({ phase: "retail", status: found.status });
                else if (found.kind === "error") setState({ phase: "error", message: found.message });
                else setState({ phase: "missing" });
              });
            }}
          />
        </Card>
      ) : null}
    </Screen>
  );
}
