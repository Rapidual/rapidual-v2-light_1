import { useState } from "react";
import { View } from "react-native";
import { Card, SwitchRow, Text } from "@rapidual/ui";
import { BIG_STORES, approveBigStore, useBigStores } from "@/data/bigStores";
import { outcome } from "@/lib/haptics";

/** Which big stores' names show in the app. Each one opens its own site. We don't deliver for them. */
export function BigStoreSwitches() {
  const on = useBigStores();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = async (id: string, next: boolean) => {
    setBusy(id);
    setError(outcome(await approveBigStore(id, next)));
    setBusy(null);
  };
  return (
    <View className="mt-7" testID="big-stores">
      <Text variant="title2" accessibilityRole="header">Big stores</Text>
      <Text variant="footnote" className="mt-1 mb-3">Turn one on only once you have their OK to use the name. It links to their own site.</Text>
      {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert">{error}</Text> : null}
      <Card>
        {BIG_STORES.map((p) => {
          const shown = on.some((x) => x.id === p.id);
          return <SwitchRow key={p.id} label={p.name} on={shown} busy={busy === p.id} disabled={busy !== null} onPress={() => void set(p.id, !shown)} testID={`big-${p.id}`} />;
        })}
      </Card>
    </View>
  );
}
