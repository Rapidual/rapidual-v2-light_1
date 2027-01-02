import { View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Text } from "@rapidual/ui";
import { heldLabel, waitingLabel } from "@/staff/lib/outbox";
import { useOps } from "@/staff/store/manifest";
import { useOutbox } from "@/staff/store/outbox";
import { useOnline } from "@/store/online";
import { useColors } from "@/theme/tokens";

/** Work this phone still has to send, and anything the server turned down. Nothing shows when there's neither. */
export function PendingNotice({ stopId }: { stopId?: string }) {
  const colors = useColors();
  const router = useRouter();
  const userId = useOps((s) => s.userId);
  const send = useOps((s) => s.sendPending);
  const waiting = useOutbox((s) => s.items.filter((i) => i.userId === userId).length);
  const held = useOutbox((s) => s.items.some((i) => i.userId === userId && i.held));
  const online = useOnline((s) => s.online);
  const sending = useOutbox((s) => s.sending);
  const all = useOutbox((s) => s.refusals);
  const dismiss = useOutbox((s) => s.dismiss);
  const refusals = all.filter((r) => r.userId === userId && (!stopId || r.stopId === stopId));

  if (waiting === 0 && refusals.length === 0) return null;
  return (
    <View className="mb-3" style={{ gap: 12 }}>
      {refusals.map((r) => (
        <Card key={r.stopId} testID={`refused-${r.stopId}`}>
          <View accessibilityRole="alert">
            <Text variant="heading">{r.photo ? `The photo at ${r.name} didn't save` : `${r.name} needs another look`}</Text>
            <Text variant="body" className="mt-1">{r.photo ? "The stop itself is fine." : "Rapidual couldn't save what you did there."} {r.message}</Text>
          </View>
          {stopId ? null : <Button title="Open stop" size="md" className="mt-3" testID={`refused-open-${r.stopId}`} onPress={() => router.push(`/(drive)/stop/${r.stopId}`)} />}
          <Button title="Dismiss" size="md" variant="ghost" className="mt-1" testID={`refused-dismiss-${r.stopId}`} onPress={() => dismiss(r.stopId)} />
        </Card>
      ))}
      {waiting === 0 ? null : stopId ? (
        // At a door the job comes first, so this is one line. It sends itself.
        <View testID="pending-work" className="flex-row items-center" accessibilityLiveRegion="polite">
          <Ionicons name="cloud-offline-outline" size={18} color={colors.ink2} />
          <Text variant="footnote" className="ml-2 flex-1">{online ? "Saved on this phone. Sending." : "No signal. Saved on this phone."}</Text>
        </View>
      ) : (
        <Card testID="pending-work">
          <View className="flex-row" accessibilityLiveRegion="polite">
            <Ionicons name="cloud-offline-outline" size={22} color={colors.ink2} />
            <Text variant="body" className="ml-3 flex-1 text-ink">{held ? heldLabel(waiting) : waitingLabel(waiting)}</Text>
          </View>
          <Button title="Send now" size="md" variant="secondary" className="mt-3" testID="pending-send" loading={sending} onPress={() => void send(true)} />
        </Card>
      )}
    </View>
  );
}
