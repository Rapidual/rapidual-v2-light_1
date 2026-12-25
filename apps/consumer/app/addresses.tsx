import { useCallback, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, ConfirmSheet, EmptyState, Screen, Text } from "@rapidual/ui";
import type { Address } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import { LoadState } from "@/components/LoadState";
import { success } from "@/lib/haptics";
import { fetchAddresses, removeAddress } from "@/lib/addresses";
import { forgetSeen, seen } from "@/lib/seen";
import { useAddressDraft } from "@/store/addressDraft";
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
  const [rows, setRows] = useState<Address[] | null>(() => seen<Address[]>("addresses") ?? null);
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState<{ item: Address; busy: boolean; error: string | null } | null>(null);

  const load = useCallback(async () => {
    const next = await fetchAddresses();
    // What's on screen stays when a refresh fails.
    if (next) setRows(next);
    setFailed(next === null);
  }, []);
  // Again after adding one, so it's in the list.
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const add = () => { useAddressDraft.getState().begin("home"); router.push("/address/search"); };
  const remove = async () => {
    if (!removing || removing.busy) return;
    setRemoving({ ...removing, busy: true, error: null });
    const error = await removeAddress(removing.item.id);
    if (error) { setRemoving({ ...removing, busy: false, error }); return; }
    success();
    forgetSeen("addresses");
    setRows((r) => r?.filter((x) => x.id !== removing.item.id) ?? null);
    setRemoving(null);
  };

  return (
    <Screen scroll onRefresh={load}>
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
        <Text variant="title">Addresses</Text>
      </View>
      {failed && rows === null ? (
        <LoadState status="error" what="your addresses" testID="addresses" onRetry={() => { setFailed(false); void load(); }} />
      ) : rows === null ? <LoadState status="loading" what="your addresses" testID="addresses" onRetry={() => void load()} /> : null}
      {(rows ?? []).map((item) => (
        <View key={item.id} className="mb-3 p-4 rounded-2xl border border-line bg-surface">
          <Text variant="headline">{item.label} · {item.line1}</Text>
          <Text variant="footnote">{item.city}, {item.state} {item.zip}</Text>
          <Text variant="eyebrow" className="mt-1 text-primary">{addressInArea(item) ? "In service area" : "Outside service area"}</Text>
          <Pressable onPress={() => setRemoving({ item, busy: false, error: null })} accessibilityRole="button" accessibilityLabel={`Remove ${item.label}, ${item.line1}`} testID={`address-remove-${item.id}`} className="self-start justify-center active:opacity-70" style={{ minHeight: 44, marginBottom: -12 }}>
            <Text variant="label" className="text-danger">Remove</Text>
          </Pressable>
        </View>
      ))}
      {rows && rows.length === 0 ? (
        <EmptyState
          testID="addresses-empty"
          title="No address yet"
          body="Add one, and booking takes a tap."
          action={{ label: "Add an address", onPress: add, testID: "address-add" }}
        />
      ) : rows ? (
        <Button title="Add another address" variant="secondary" testID="address-add" onPress={add} />
      ) : null}
      <ConfirmSheet
        testID="address-remove" open={removing !== null} title="Remove this address?" body={removing ? `${removing.item.line1}, ${removing.item.city}` : ""}
        confirmLabel="Remove it" cancelLabel="Keep it" destructive busy={removing?.busy ?? false} error={removing?.error ?? undefined}
        onConfirm={() => void remove()} onCancel={() => setRemoving(null)}
      />
    </Screen>
  );
}
