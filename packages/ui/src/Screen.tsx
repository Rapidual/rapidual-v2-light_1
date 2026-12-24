import { View, ScrollView } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import type { ReactNode } from "react";
import { space } from "./theme/tokens";

/**
 * The space to leave under the last thing on a scrolling screen: what the phone
 * needs for its home bar, then room to breathe. Inside the tabs the tab bar
 * already covers the home bar, and AppTabs reports none left.
 */
export const useScrollEnd = (extra: number = space[8]): number => useSafeAreaInsets().bottom + extra;

/** The same for a bar of buttons fixed to the bottom. */
export const useBarEnd = (): number => Math.max(useSafeAreaInsets().bottom, space[3]) + space[1];

export function Screen({
  children,
  scroll = false,
  className = "",
}: {
  children: ReactNode;
  scroll?: boolean;
  className?: string;
}) {
  const paddingBottom = useScrollEnd();
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      {scroll ? (
        <ScrollView className={`flex-1 px-5 ${className}`} contentContainerStyle={{ paddingBottom }} showsVerticalScrollIndicator={false}>{children}</ScrollView>
      ) : (
        <View className={`flex-1 px-5 ${className}`}>{children}</View>
      )}
    </SafeAreaView>
  );
}
