import { Children, createContext, useContext, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { tick } from "@/lib/haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import { showPhone } from "@/lib/driverApplication";

export const DASH = "–";

/** A number and what it is. Nothing measured is a dash, read as "no data yet". */
export function Figure({ label, value, note, testID }: { label: string; value: string; note?: string; testID?: string }) {
  const large = useLargeText();
  const pairs = useContext(Pairs);
  return (
    <View testID={testID} accessible accessibilityLabel={[`${label}, ${value === DASH ? "no data yet" : value}`, note].filter(Boolean).join(". ")} style={{ minWidth: large ? "100%" : pairs ? "44%" : 96, flexGrow: 1, flexBasis: large ? undefined : 0 }}>
      <Text variant="title2" style={{ fontVariant: ["tabular-nums"] }}>{value}</Text>
      <Text variant="footnote" className="mt-0.5">{label}</Text>
      {note ? <Text variant="caption" className="mt-0.5">{note}</Text> : null}
    </View>
  );
}
const Pairs = createContext(false);
/** Three across. Four go two and two, so one is never left alone. */
export const Figures = ({ children }: { children: ReactNode }) => (
  <Pairs.Provider value={Children.count(children) === 4}>
    <View className="flex-row flex-wrap" style={{ columnGap: 12, rowGap: 14 }}>{children}</View>
  </Pairs.Provider>
);

/** Pick one of a few. Stacks at the largest text sizes. */
export function Segments<T extends string>({ options, value, onChange, label }: { options: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  const { colors } = useTheme();
  const large = useLargeText();
  return (
    <View className={`${large ? "" : "flex-row "}rounded-2xl bg-surface-2 p-1 mb-4`} accessibilityRole="tablist" accessibilityLabel={label}>
      {options.map((o) => (
        <Pressable key={o.id} testID={`segment-${o.id}`} onPress={() => { tick(); onChange(o.id); }} accessibilityRole="tab" accessibilityState={{ selected: value === o.id }} style={{ minHeight: 44, paddingVertical: 6 }} className={`${large ? "" : "flex-1 "}items-center justify-center rounded-xl px-1 ${value === o.id ? "bg-primary" : ""}`}>
          <Text variant="subhead" className="text-center" style={{ color: value === o.id ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Taps to call. Nothing at all when there's no number. */
export function Call({ who, phone }: { who: string; phone: string | null }) {
  const { colors } = useTheme();
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "").slice(-10);
  return (
    <Pressable onPress={() => { Linking.openURL(`tel:${digits}`).catch(() => undefined); }} accessibilityRole="link" accessibilityLabel={`Call ${who}, ${showPhone(digits)}`} style={{ minHeight: 44 }} className="flex-row items-center">
      <Ionicons name="call" size={18} color={colors.primary} />
      <Text variant="body" className="ml-2 text-primary">{showPhone(digits)}</Text>
    </Pressable>
  );
}

export function BackTitle({ title, onBack, right }: { title: string; onBack: () => void; right?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center pt-2 mb-3">
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
        <Ionicons name="chevron-back" size={26} color={colors.ink} />
      </Pressable>
      <Text variant="title" accessibilityRole="header" className="flex-1">{title}</Text>
      {right}
    </View>
  );
}
