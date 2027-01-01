import { useCallback, useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card, Button, EmptyState } from "@rapidual/ui";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useColors } from "@/theme/tokens";
import { laundryTrackPath, resolveOrderDestination } from "@/lib/orders";
import { useGoBack } from "@/hooks/useGoBack";

type ViewState =
  | { phase: "loading" }
  | { phase: "missing" }
  | { phase: "error"; message: string };

export default function OrderLink() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/activity");
  const router = useRouter();
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const id = typeof orderId === "string" ? orderId : "";
  const [state, setState] = useState<ViewState>({ phase: "loading" });

  const open = useCallback(async (still: () => boolean) => {
    setState({ phase: "loading" });
    const found = await resolveOrderDestination(id);
    if (!still()) return;
    if (found.kind === "laundry") router.replace(laundryTrackPath(id));
    else if (found.kind === "store") router.replace(`/shop/order/${id}`);
    else setState(found.kind === "error" ? { phase: "error", message: found.message } : { phase: "missing" });
  }, [id, router]);
  useEffect(() => {
    let here = true;
    void open(() => here);
    return () => { here = false; };
  }, [open]);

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
            onPress={() => void open(() => true)}
          />
        </Card>
      ) : null}
    </Screen>
  );
}
