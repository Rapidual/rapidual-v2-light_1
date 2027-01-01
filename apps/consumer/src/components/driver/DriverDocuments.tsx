import { useCallback, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { pacificDate, yearDayLabel } from "@rapidual/shared";
import { Button, Card, Input, ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { daysUntil, fetchRenewals, parseDay, RENEWALS, sendRenewal, typeDay, type DriverApplication, type Renewal, type RenewalKind } from "@/lib/driverApplication";
import { pickCustodyPhoto } from "@/lib/photos";

const KINDS: readonly RenewalKind[] = ["license", "insurance"];

/** An approved driver's license and insurance: how long each is good for, and a way to send a new one. */
export function DriverDocuments({ application }: { application: DriverApplication }) {
  const { colors } = useTheme();
  const [sent, setSent] = useState<Renewal[] | null>(null);
  const [renewing, setRenewing] = useState<RenewalKind | null>(null);
  const load = useCallback(async () => {
    const read = await fetchRenewals("mine");
    // A failed read keeps what was there. The dates below still show either way.
    if (read) setSent(read);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const today = pacificDate();

  if (renewing) return <Renew kind={renewing} onClose={() => setRenewing(null)} onSent={async () => { await load(); setRenewing(null); }} />;
  return (
    <View className="mt-6" testID="driver-documents">
      <Text variant="headline" accessibilityRole="header" className="mb-2">Your documents</Text>
      <ListGroup>
        {KINDS.map((kind) => {
          const end = kind === "license" ? application.licenseExpires : application.insuranceExpires;
          const left = end ? daysUntil(end, today) : -1;
          const latest = sent?.find((r) => r.kind === kind);
          const waiting = latest?.status === "submitted";
          const returned = latest?.status === "returned" && latest.note;
          const soon = left <= 30;
          const until = end ? yearDayLabel(end) : "";
          const detail = waiting ? "You sent a new one. We're checking it."
            : returned ? `Please send it again: ${latest.note}`
              : left < 0 ? `Ended ${until}. Send the new one to go online.`
                : left === 0 ? "Ends today. Tap to send the new one."
                  : soon ? `Ends ${until}, in ${left} ${left === 1 ? "day" : "days"}. Tap to send the new one.` : `Good until ${until}`;
          return (
            <ListRow
              key={kind}
              testID={`document-${kind}`}
              title={RENEWALS[kind].title}
              detail={detail}
              hint={waiting ? undefined : "Sends a new one"}
              icon={<Ionicons name={waiting ? "hourglass-outline" : soon || returned ? "alert-circle" : "checkmark-circle"} size={24} color={waiting ? colors.ink2 : soon || returned ? colors.danger : colors.primary} />}
              trailing={waiting ? undefined : <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
              onPress={waiting ? undefined : () => setRenewing(kind)}
            />
          );
        })}
      </ListGroup>
    </View>
  );
}

function Renew({ kind, onClose, onSent }: { kind: RenewalKind; onClose: () => void; onSent: () => Promise<void> }) {
  const { colors } = useTheme();
  const { photos } = RENEWALS[kind];
  const [typed, setTyped] = useState("");
  const [uris, setUris] = useState<(string | null)[]>(photos.map(() => null));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const day = parseDay(typed);
  const wrong = !day ? "Use month, day, and year, like 3/9/2029" : day <= pacificDate() ? "This one has already ended" : undefined;
  const left = uris.filter((u) => !u).length;

  const send = async () => {
    setTried(true);
    setError(null);
    if (wrong || !day || left > 0) return;
    setBusy(true);
    const problem = await sendRenewal(kind, day, uris.flatMap((u) => u ?? []));
    if (!problem) await onSent();
    setBusy(false);
    setError(problem);
  };
  return (
    <Card className="mt-6" testID={`renew-${kind}`}>
      <Text variant="title2" accessibilityRole="header">{`Your new ${kind}`}</Text>
      <Text variant="subhead" className="mt-1 mb-4">Only Rapidual's team can see it.</Text>
      <Input label="New end date" value={typed} onChangeText={(v) => setTyped(typeDay(v))} error={tried ? wrong : undefined} placeholder="MM/DD/YYYY" keyboardType="number-pad" testID="renew-date" />
      <ListGroup>
        {photos.map((name, i) => (
          <ListRow
            key={name}
            testID={`renew-photo-${i}`}
            title={name}
            detail={uris[i] ? "Added. Tap to replace it." : "All four corners showing"}
            icon={<Ionicons name={uris[i] ? "checkmark-circle" : "camera-outline"} size={24} color={uris[i] ? colors.primary : colors.ink2} />}
            onPress={busy ? undefined : () => { void pickCustodyPhoto().then((uri) => { if (uri) setUris((now) => now.map((u, at) => (at === i ? uri : u))); }); }}
          />
        ))}
      </ListGroup>
      {error ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="renew-error">{error}</Text> : null}
      <Button className="mt-5" title={left > 0 ? `${left} ${left === 1 ? "photo" : "photos"} to go` : "Send it"} disabled={left > 0} loading={busy} onPress={() => void send()} testID="renew-send" />
      <Button title="Not now" variant="ghost" size="md" className="mt-1" disabled={busy} onPress={onClose} />
    </Card>
  );
}
