import { useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Badge, Button, Card, Text, useTheme } from "@rapidual/ui";
import { outcome } from "@/lib/haptics";
import { joinPharmacyList } from "./data";
import { joinedPharmacy } from "./useSameDay";

/** Not something we do yet, and it says so. */
export function Pharmacy({ waiting, className = "" }: { waiting: boolean; className?: string }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const join = async () => {
    setBusy(true);
    const problem = outcome(await joinPharmacyList());
    setBusy(false);
    setError(problem);
    if (!problem) joinedPharmacy();
  };
  return (
    <Card className={className} testID="pharmacy">
      <Badge label="Coming soon" tone="navy" />
      <Text variant="title2" className="mt-2">Prescriptions</Text>
      <Text variant="body" className="mt-1">We can't deliver prescriptions yet.</Text>
      {error ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert">{error}</Text> : null}
      {waiting ? (
        <View className="flex-row items-center mt-3" accessibilityLiveRegion="polite"><Ionicons name="checkmark-circle" size={20} color={colors.primary} /><Text variant="body" className="ml-2" style={{ flexShrink: 1 }} testID="pharmacy-waiting">We'll tell you when we can.</Text></View>
      ) : <Button title="Notify me" variant="secondary" className="mt-3" loading={busy} onPress={() => void join()} testID="pharmacy-notify" />}
    </Card>
  );
}
