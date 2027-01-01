import { Pressable, View } from "react-native";
import { felt } from "./feel";
import { Text } from "./Text";
import { useLargeText } from "./ListRow";
import { useTheme } from "./theme/ThemeProvider";

/** A setting that is on or off. The whole row is the button, and at large text the switch moves under the words. */
export function SwitchRow({ on, label, detail, onPress, busy = false, disabled = false, testID, className = "" }: {
  on: boolean; label: string; detail?: string; onPress: () => void; busy?: boolean; disabled?: boolean; testID: string; className?: string;
}) {
  const { colors } = useTheme();
  const large = useLargeText();
  const off = busy || disabled;
  return (
    <Pressable
      testID={testID}
      onPress={() => { felt(); onPress(); }}
      disabled={off}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, busy, disabled: off }}
      accessibilityLabel={detail ? `${label}. ${detail}` : label}
      className={`${large ? "" : "flex-row items-center"} py-3 ${className}`}
      style={{ minHeight: 60, gap: large ? 10 : 0, opacity: disabled ? 0.5 : 1 }}
    >
      <View className={large ? "" : "flex-1 mr-3"}>
        <Text variant={detail ? "headline" : "body"} className="text-ink">{label}</Text>
        {detail ? <Text variant="footnote" className="mt-0.5">{detail}</Text> : null}
      </View>
      <View style={{ width: 52, height: 32, borderRadius: 16, padding: 3, backgroundColor: on ? colors.primary : colors.surface2, borderWidth: 1, borderColor: on ? colors.primary : colors.ink3, alignItems: on ? "flex-end" : "flex-start" }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: on ? colors.onPrimary : colors.ink3 }} />
      </View>
    </Pressable>
  );
}
