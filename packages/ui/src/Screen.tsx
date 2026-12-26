import { RefreshControl, ScrollView, View, type RefreshControlProps } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useState, type ReactElement, type ReactNode } from "react";
import { felt } from "./feel";
import { useLargeText } from "./ListRow";
import { space } from "./theme/tokens";
import { useTheme } from "./theme/ThemeProvider";

/**
 * The space to leave under the last thing on a scrolling screen: what the phone
 * needs for its home bar, then room to breathe. Inside the tabs the tab bar
 * already covers the home bar, and AppTabs reports none left.
 */
export const useScrollEnd = (extra: number = space[8]): number => useSafeAreaInsets().bottom + extra;

/** The same for a bar of buttons fixed to the bottom. */
export const useBarEnd = (): number => Math.max(useSafeAreaInsets().bottom, space[3]) + space[1];

/** The pull-down spinner, for a page that scrolls by itself. Undefined where there's nothing to ask for. */
export function usePull(onRefresh?: () => Promise<unknown>): ReactElement<RefreshControlProps> | undefined {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  if (!onRefresh) return undefined;
  return <RefreshControl refreshing={busy} tintColor={colors.ink3} onRefresh={() => { felt(); setBusy(true); void onRefresh().catch(() => undefined).finally(() => setBusy(false)); }} />;
}

export function Screen({
  children,
  scroll = false,
  className = "",
  onRefresh,
  footer,
}: {
  children: ReactNode;
  scroll?: boolean;
  className?: string;
  /** Pull down to ask again. Only with `scroll`. */
  onRefresh?: () => Promise<unknown>;
  /** The one thing to do here, always in reach at the bottom. At large text it comes last instead, so it doesn't cover half the page. Only with `scroll`. */
  footer?: ReactNode;
}) {
  const barEnd = useBarEnd();
  const end = useScrollEnd();
  const pinned = !useLargeText() && footer ? footer : null;
  const paddingBottom = pinned ? space[6] : end;
  const pull = usePull(onRefresh);
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      {scroll ? (
        // The sides are padded inside. On the web, a pull-down wraps the list and would pad it twice.
        <ScrollView className={`flex-1 ${className}`} contentContainerStyle={{ paddingBottom, paddingHorizontal: space[5] }} showsVerticalScrollIndicator={false} refreshControl={pull} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">{children}{footer && !pinned ? <View className="mt-6">{footer}</View> : null}</ScrollView>
      ) : (
        <View className={`flex-1 px-5 ${className}`}>{children}</View>
      )}
      {pinned ? <View className="px-5 pt-3 border-t border-line bg-surface" style={{ paddingBottom: barEnd }}>{pinned}</View> : null}
    </SafeAreaView>
  );
}
