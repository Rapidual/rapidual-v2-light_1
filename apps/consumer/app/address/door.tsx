import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Address } from "@rapidual/shared";
import { Button, EmptyState, Input, Screen, SwitchRow, Text, useLargeText } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { Choice } from "@/components/OrderRows";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchAddresses } from "@/lib/addresses";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { DETERGENT, ENTRY, HANDOFF, PLAIN, WATER, fetchDetails, saveDetails, useSavedOn, type Details } from "@/saved/data";

/** How to get in at one address, and how they like their laundry there. Every order to it starts with these. */
export default function AtTheDoor() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/addresses");
  const on = useSavedOn(), large = useLargeText();
  const [state, setState] = useState<{ status: "loading" | "error" | "missing" } | { status: "ready"; address: Address }>({ status: "loading" });
  const [d, setD] = useState<Details>(PLAIN);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [addresses, found] = await Promise.all([fetchAddresses(), fetchDetails(id)]);
    const address = addresses?.find((a) => a.id === id);
    if (found) setD(found);
    setState(addresses && found !== undefined ? (address ? { status: "ready", address } : { status: "missing" }) : { status: "error" });
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const set = (change: Partial<Details>) => setD((was) => ({ ...was, ...change }));
  if (state.status !== "ready" || !on) {
    return (
      <Screen>
        <Header title="At the door" onBack={goBack} />
        {state.status === "missing" || (state.status === "ready" && !on) ? <EmptyState testID="door-missing" title={on ? "We can't find that address" : "This isn't open yet"} action={{ label: "See your addresses", onPress: () => router.replace("/addresses") }} />
          : <LoadState status={state.status === "error" ? "error" : "loading"} what="this address" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="door" />}
      </Screen>
    );
  }
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const problem = outcome(await saveDetails(id, d));
    setBusy(false);
    setError(problem);
    if (!problem) goBack();
  };
  return (
    <Screen scroll footer={
      <View>
        {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="door-error">{error}</Text> : null}
        <Button title="Save" loading={busy} onPress={() => void save()} testID="door-save" />
      </View>
    }>
      <Header title="At the door" onBack={goBack} />
      <View testID="door-screen">
        <Text variant="body">{`${state.address.label}, ${state.address.line1}. Only the people handling your orders see this.`}</Text>
        <Text variant="title2" accessibilityRole="header" className="mt-6 mb-3">Getting in</Text>
        <Pills label="Getting in" testID="door-entry" options={ENTRY} selected={d.entry ?? "none"} onSelect={(k) => set({ entry: ENTRY.find((e) => e.key === k && k !== "none")?.key as Details["entry"] ?? null })} />
        <Input className="mt-4" label="Gate code (optional)" value={d.gateCode} onChangeText={(gateCode) => set({ gateCode })} maxLength={40} autoCorrect={false} autoCapitalize="characters" testID="door-code" />
        <Text variant="title2" accessibilityRole="header" className="mt-4 mb-1">Dropping off</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Dropping off">{HANDOFF.map((h) => <Choice key={h.key} on={d.handoff === h.key} title={h.title} onPress={() => set({ handoff: h.key })} testID={`door-handoff-${h.key}`} />)}</View>
        <Input className="mt-4" label="Best spot (optional)" value={d.spot} onChangeText={(spot) => set({ spot })} placeholder="Bench by the side door" maxLength={80} multiline={large} testID="door-spot" />
        <Input label="Anything else (optional)" value={d.note} onChangeText={(note) => set({ note })} placeholder="Where to park, a friendly dog" maxLength={300} multiline testID="door-note" />
        <Text variant="title2" accessibilityRole="header" className="mt-4">Laundry from here</Text>
        <Text variant="label" className="mt-3 mb-2">Detergent</Text>
        <Pills label="Detergent" testID="door-detergent" options={DETERGENT} selected={d.detergent} onSelect={(k) => set({ detergent: DETERGENT.find((x) => x.key === k)?.key ?? "standard" })} />
        <Text variant="label" className="mt-4 mb-2">Water</Text>
        <Pills label="Water" testID="door-water" options={WATER} selected={d.water} onSelect={(k) => set({ water: WATER.find((x) => x.key === k)?.key ?? "warm" })} />
        <SwitchRow className="mt-2" on={d.hangDry} label="Hang dry" onPress={() => set({ hangDry: !d.hangDry })} testID="door-hang" />
        <SwitchRow on={d.delicates} label="Wash delicates apart" onPress={() => set({ delicates: !d.delicates })} testID="door-delicates" />
      </View>
    </Screen>
  );
}
