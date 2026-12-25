import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Button, EmptyState, Screen, Text } from "@rapidual/ui";
import type { Address } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import { LoadState } from "@/components/LoadState";
import { fetchAddresses } from "@/lib/addresses";
import { addressInArea } from "@/components/booking/model";
import { useGoBack } from "@/hooks/useGoBack";

/**
 * Saved pickup addresses. New ones come from the address search flow.
 * This screen does not store the device GPS position as an address.
 */
export default function Addresses() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  const router = useRouter();
  const [rows, setRows] = useState<Address[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setFailed(false);
    const next = await fetchAddresses();
    if (next === null) {
      setFailed(true);
      setRows(null);
      return;
    }
    setRows(next);
  };

  useEffect(() => { void load(); }, []);

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
          testID="nav-back"
          className="mr-3 items-center justify-center"
          style={{ width: 44, height: 44 }}
        >
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title">Pickup address</Text>
      </View>
      {failed ? (
        <LoadState status="error" what="your addresses" testID="addresses" onRetry={() => void load()} />
      ) : rows === null ? <LoadState status="loading" what="your addresses" testID="addresses" onRetry={() => void load()} /> : null}
      {(rows ?? []).map((item) => (
        <View key={item.id} className="mb-3 p-4 rounded-2xl border border-line bg-surface">
          <Text variant="headline">{item.label} · {item.line1}</Text>
          <Text variant="footnote">{item.city}, {item.state} {item.zip}</Text>
          <Text variant="eyebrow" className="mt-1 text-primary">{addressInArea(item) ? "In service area" : "Outside service area"}</Text>
        </View>
      ))}
      {rows && rows.length === 0 ? (
        <EmptyState
          testID="addresses-empty"
          title="No address yet"
          body="Add one, and booking takes a tap."
          action={{ label: "Add an address", onPress: () => router.push("/address/search"), testID: "address-add" }}
        />
      ) : rows ? (
        <Button title="Add another address" variant="secondary" testID="address-add" onPress={() => router.push("/address/search")} />
      ) : null}
    </Screen>
  );
}
