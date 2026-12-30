import { useCallback, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, EmptyState, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import type { MyPartner, MyStore } from "./data";
import { currentStore, usePartner } from "./store";

/** Loads their account, then shows the screen for the store they picked. */
export function WithStore({ title, children }: { title: string; children: (store: MyStore, partner: MyPartner) => ReactNode }) {
  const router = useRouter();
  const { status, partner, load } = usePartner();
  const store = usePartner(currentStore);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  return (
    <Screen scroll>
      <Text variant="title" accessibilityRole="header" className="pt-2 mb-4">{title}</Text>
      {status !== "ready" ? <LoadState status={status} what="your store" onRetry={() => void load()} testID="partner" /> : !partner ? (
        <EmptyState testID="partner-none" title="This account has no store" action={{ label: "Sell with Rapidual", onPress: () => router.push("/sell") }} />
      ) : !store ? (
        <Card testID="partner-first-store">
          <Text variant="title2">Add your store</Text>
          <Text variant="body" className="mt-1">Its name, address, and hours. Takes about 2 minutes.</Text>
          <Button title="Add your store" className="mt-4" onPress={() => router.push("/store-edit")} testID="partner-add-store" />
        </Card>
      ) : (
        <>
          <StorePicker stores={partner.stores} current={store.id} />
          {children(store, partner)}
        </>
      )}
    </Screen>
  );
}

/** Only for someone with more than one store. */
function StorePicker({ stores, current }: { stores: readonly MyStore[]; current: string }) {
  const choose = usePartner((s) => s.choose);
  if (stores.length < 2) return null;
  return <Pills label="Store" options={stores.map((s) => ({ key: s.id, label: s.name }))} selected={current} onSelect={choose} testID="store-pick" className="mb-4" />;
}

/** A few choices, one of them on. They wrap, so none is hidden off the side. */
export function Pills({ options, selected, onSelect, label, testID, className = "" }: { options: readonly { key: string; label: string }[]; selected: string; onSelect: (key: string) => void; label: string; testID: string; className?: string }) {
  const { colors } = useTheme();
  return (
    <View className={`flex-row flex-wrap ${className}`} style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.key === selected;
        return (
          <Pressable key={o.key} onPress={() => { tick(); onSelect(o.key); }} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label} testID={`${testID}-${o.key}`} style={{ minHeight: 44, maxWidth: "100%" }} className={`rounded-full px-4 py-2 items-center justify-center border ${on ? "bg-primary border-primary" : "bg-surface border-line"}`}>
            <Text variant="subhead" style={{ color: on ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Problem({ message, testID }: { message: string | null; testID: string }) {
  return message ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID={testID}>{message}</Text> : null;
}

export function Done({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row mb-3" accessibilityLiveRegion="polite">
      <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
      <Text variant="body" className="ml-2 flex-1">{children}</Text>
    </View>
  );
}
