import { Pressable, View } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useTheme } from "@rapidual/ui";

/** One of a few answers. The whole row is the button. */
export function Choice({ on, title, detail, price, onPress, testID }: { on: boolean; title: string; detail?: string; price?: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID} onPress={() => { tick(); onPress(); }} accessibilityRole="radio" accessibilityState={{ checked: on }}
      accessibilityLabel={[title, detail, price].filter(Boolean).join(". ")}
      className={`flex-row items-center rounded-2xl border-2 px-4 py-3 mt-2 ${on ? "border-primary bg-primary-soft" : "border-line bg-surface"}`}
      style={{ minHeight: 60 }}
    >
      <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? colors.primary : colors.ink3} />
      <View className="flex-1 ml-3">
        <View className="flex-row flex-wrap justify-between" style={{ columnGap: 8 }}>
          <Text variant="headline" style={{ flexShrink: 1 }}>{title}</Text>
          {price ? <Text variant="headline">{price}</Text> : null}
        </View>
        {detail ? <Text variant="footnote" className="mt-0.5">{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A label and an amount, read as one. */
export function PriceLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View className="flex-row flex-wrap justify-between py-1" style={{ columnGap: 12 }} accessible accessibilityLabel={`${label}, ${value}`}>
      <Text variant={strong ? "headline" : "body"} style={{ flexShrink: 1 }}>{label}</Text>
      <Text variant={strong ? "headline" : "body"} style={{ fontVariant: ["tabular-nums"] }}>{value}</Text>
    </View>
  );
}
