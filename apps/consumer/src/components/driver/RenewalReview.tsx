import { useState } from "react";
import { View } from "react-native";
import { whenLabel, yearDayLabel } from "@rapidual/shared";
import { Badge, Button, Card, Input, Text } from "@rapidual/ui";
import { DriverPhotos } from "@/components/driver/DriverPhotos";
import { RENEWALS, reviewRenewal, type Renewal } from "@/lib/driverApplication";
import { outcome } from "@/lib/haptics";

/** Admin: a driver's new license or insurance. */
export function RenewalReview({ renewal, onDone }: { renewal: Renewal; onDone: () => Promise<void> }) {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, photos } = RENEWALS[renewal.kind];

  const decide = async (approve: boolean) => {
    setBusy(true);
    setError(null);
    const problem = outcome(await reviewRenewal(renewal, approve, note.trim()));
    setBusy(false);
    if (problem) setError(problem);
    else await onDone();
  };
  return (
    <Card className="mb-4" testID={`renewal-${renewal.userId}-${renewal.kind}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2" style={{ flexShrink: 1 }}>{renewal.name || "Driver"}</Text>
        <Badge label={`New ${renewal.kind}`} tone="navy" />
      </View>
      <Text variant="footnote" className="mt-1">Sent {whenLabel(renewal.sentAt)}</Text>
      <Text variant="body" className="mt-3 mb-3">{`They say it's good until ${yearDayLabel(renewal.expires)}. Check that against the photo.`}</Text>
      <DriverPhotos photos={photos.map((name, i) => ({ title: photos.length > 1 ? `${title}, ${name.toLowerCase()}` : name, path: renewal.photos[i] ?? null }))} />
      {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="renewal-error">{error}</Text> : null}
      {writing ? (
        <View className="mt-4">
          <Input label="What should they fix? They'll see this." value={note} onChangeText={setNote} multiline maxLength={500} testID="renewal-note" />
          <Button title="Send it back" disabled={!note.trim()} loading={busy} onPress={() => void decide(false)} testID="renewal-return-yes" />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" disabled={busy} onPress={() => { setWriting(false); setNote(""); }} />
        </View>
      ) : (
        <View className="mt-4">
          <Button title="The date and photo match" loading={busy} onPress={() => void decide(true)} testID="renewal-approve" />
          <Button title="Ask for a new photo" variant="secondary" className="mt-2" disabled={busy} onPress={() => setWriting(true)} testID="renewal-return" />
        </View>
      )}
    </Card>
  );
}
