import { Children, isValidElement, type ReactNode } from "react";
import { Pressable, View, useWindowDimensions, type AccessibilityRole } from "react-native";
import { Text } from "./Text";

/** Past this text size a row's value moves under its title, so neither is squeezed. */
export const STACK_ROWS_AT = 1.6;
const NARROW = 380, STACK_ON_NARROW_AT = 1.3;

/** True when the person's text is large enough that side-by-side things should stack. */
export const useLargeText = (): boolean => {
  const { fontScale, width } = useWindowDimensions();
  // An iPhone SE is 375 across, and so is an iPhone app on an iPad. Side by side runs out of room there sooner.
  return fontScale >= STACK_ROWS_AT || (width < NARROW && fontScale >= STACK_ON_NARROW_AT);
};

/** A card of rows with a hairline between them. The same in every mode; only the theme differs. */
export function ListGroup({ children, className = "", testID }: { children: ReactNode; className?: string; testID?: string }) {
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View testID={testID} className={`rounded-2xl bg-surface border border-line overflow-hidden ${className}`}>
      {rows.map((row, i) => <View key={row.key ?? i} className={i > 0 ? "border-t border-line" : ""}>{row}</View>)}
    </View>
  );
}

/** One row: an icon, a title, an optional second line, and what is on the right. */
export function ListRow({
  icon, title, detail, value, trailing, onPress, testID, role = "button", label, hint,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  value?: string;
  /** Usually a chevron. Left out at large text sizes, where the words need the room. */
  trailing?: ReactNode;
  onPress?: () => void;
  testID?: string;
  role?: AccessibilityRole;
  label?: string;
  hint?: string;
}) {
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= STACK_ROWS_AT;
  // A long value, like an email, needs its own line sooner.
  const stacked = large || (fontScale > 1.1 && (value?.length ?? 0) > 16);
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      accessible
      accessibilityRole={onPress ? role : "text"}
      accessibilityLabel={label ?? [title, value, detail].filter(Boolean).join(", ")}
      accessibilityHint={hint}
      style={{ minHeight: 56 }}
      className="flex-row items-center px-4 py-3 active:bg-surface-2"
    >
      {/* At large text the words need that room more. */}
      {icon && !large ? <View className="mr-3" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{icon}</View> : null}
      <View className={`flex-1 ${stacked ? "" : "flex-row items-center"}`}>
        <View className={stacked ? "" : "flex-1"}>
          <Text variant={detail ? "headline" : "body"}>{title}</Text>
          {detail ? <Text variant="footnote" className="mt-0.5">{detail}</Text> : null}
        </View>
        {value ? <Text variant="body" className={`text-primary ${stacked ? "mt-1" : "ml-3"}`}>{value}</Text> : null}
      </View>
      {trailing && !large ? <View className="ml-2" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{trailing}</View> : null}
    </Pressable>
  );
}
