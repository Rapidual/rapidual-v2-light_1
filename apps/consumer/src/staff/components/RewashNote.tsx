import { useEffect, useState } from "react";
import { View } from "react-native";
import { Text } from "@rapidual/ui";
import { useRewashes } from "@/staff/store/rewashes";
import { StaffPhoto } from "@/staff/components/StaffPhoto";

/** What to look for, on the bench, before anyone counts. */
export function RewashNote({ orderId }: { orderId: string }) {
  const note = useRewashes((s) => s.notes.find((n) => n.orderId === orderId));
  const load = useRewashes((s) => s.load);
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (!asked) { setAsked(true); void load(); } }, [asked, load]);
  if (!note) return null;
  return (
    <View className="mt-3 rounded-2xl bg-surface-2 px-4 py-3" testID="rewash-note" accessible accessibilityLabel={`Free rewash. ${note.note ?? ""}`}>
      <Text variant="headline">Free rewash. Nothing to charge.</Text>
      {note.note ? <Text variant="body" className="mt-1">{note.note}</Text> : null}
      {note.photoPath ? <StaffPhoto path={note.photoPath} /> : null}
    </View>
  );
}
