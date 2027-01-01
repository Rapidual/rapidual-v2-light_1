import { useEffect, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Text, useTheme } from "@rapidual/ui";
import { enablePushFromUser, readPushStatus } from "@/lib/push";
import { success } from "@/lib/haptics";

/**
 * Offers notifications at the moment they're worth something, instead of at launch. Only someone who has never been
 * asked sees it, and the button goes straight to the phone's own question. It's gone once they've answered.
 */
export function PushAsk({ title, style }: { title: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void readPushStatus().then((s) => { if (live) setAsk(s.kind === "permission" && s.permission === "undetermined"); });
    return () => { live = false; };
  }, []);
  if (!ask) return null;
  const turnOn = async () => {
    setBusy(true);
    const result = await enablePushFromUser().catch(() => null);
    if (result?.ok) success();
    setBusy(false);
    setAsk(false);
  };
  return (
    <Card style={style} testID="push-ask">
      <View className="flex-row items-center">
        <Ionicons name="notifications-outline" size={22} color={colors.primary} />
        <Text variant="body" className="ml-3 flex-1">{title}</Text>
      </View>
      <Button title="Turn on notifications" variant="secondary" size="md" className="mt-3" loading={busy} onPress={() => void turnOn()} testID="push-ask-on" />
    </Card>
  );
}
