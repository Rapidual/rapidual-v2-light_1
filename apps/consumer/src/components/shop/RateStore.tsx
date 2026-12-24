import { useState } from "react";
import { View } from "react-native";
import { Button, Input, Text } from "@rapidual/ui";
import { Stars } from "@/components/Stars";
import { rateStore } from "@/data/shopOrder";
import { failure, success } from "@/lib/haptics";

/** Under each store on a delivered order. The store sees the stars and the words, not who wrote them. */
export function RateStore({ orderId, storeId, storeName, rated }: { orderId: string; storeId: string; storeName: string; rated: number | null }) {
  const [saved, setSaved] = useState(rated);
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (saved) return <Text variant="footnote" className="mt-3 pt-3 border-t border-line" testID={`rated-${storeId}`}>{`You gave ${storeName} ${saved} ${saved === 1 ? "star" : "stars"}. Thank you.`}</Text>;
  const send = async () => {
    setBusy(true);
    setError(null);
    const problem = await rateStore(orderId, storeId, stars, note);
    setBusy(false);
    if (problem) { failure(); setError(problem); }
    else { success(); setSaved(stars); }
  };
  return (
    <View className="mt-3 pt-3 border-t border-line" testID={`rate-${storeId}`}>
      <Text variant="body">{`How was ${storeName}?`}</Text>
      <Stars value={stars} onChange={setStars} testID={`rate-${storeId}-star`} />
      {stars > 0 ? (
        <View className="mt-3">
          <Input label="Anything to tell them? (optional)" value={note} onChangeText={setNote} maxLength={300} multiline testID={`rate-${storeId}-note`} />
          <Text variant="footnote" className="-mt-2 mb-3">They won't see your name.</Text>
          {error ? <Text accessibilityRole="alert" className="text-danger mb-3" testID={`rate-${storeId}-error`}>{error}</Text> : null}
          <Button title="Send" size="md" loading={busy} onPress={() => void send()} testID={`rate-${storeId}-send`} />
        </View>
      ) : null}
    </View>
  );
}
