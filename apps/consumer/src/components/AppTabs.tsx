import { useMemo, type ComponentProps, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import { tick } from "@/lib/haptics";
import { Text, TAB_LABEL_MAX_FONT_SIZE, useTheme } from "@rapidual/ui";

export interface AppTab { name: string; title: string; icon: ComponentProps<typeof Ionicons>["name"]; testID?: string; /** How many things are waiting behind it. */ badge?: number; /** Nothing behind it right now, so it isn't shown. */ hidden?: boolean }

const ICON = 25;
/** The library draws the icon in a 28-point box, and the label's line is 16. */
const ICON_BOX = 28;
const LABEL = 16;
/** The library pads each tab by this, on every side. */
const PAD = 5;

/** Five tabs leave each label less room than four, so they stop growing sooner. Holding a tab still shows it large. */
export const labelGrowth = (tabs: number): number => (tabs > 4 ? 1.25 : TAB_LABEL_MAX_FONT_SIZE);

/** iOS's bar is 49 points for a 10-point label. Ours is a little taller, because its label is 12 and grows with the person's text size. */
export function tabBarHeight(fontScale: number, bottomInset: number, tabs = 4): number {
  const grown = Math.min(Math.max(fontScale, 1), labelGrowth(tabs));
  return Math.ceil(PAD + ICON_BOX + LABEL * grown + PAD + 2) + bottomInset;
}

/** The tab bar covers the home bar, so a screen above it has none left to avoid. */
function AboveTabBar({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const inside = useMemo(() => ({ ...insets, bottom: 0 }), [insets]);
  return <SafeAreaInsetsContext.Provider value={inside}>{children}</SafeAreaInsetsContext.Provider>;
}

/** The tab bar for every mode. Customer is light and staff is dark, from the theme around it. */
export function AppTabs({ tabs }: { tabs: readonly AppTab[] }) {
  const shown = tabs.filter((t) => !t.hidden).length;
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  return (
    <Tabs
      screenLayout={({ children }) => <AboveTabBar>{children}</AboveTabBar>}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.ink2,
        tabBarLabelPosition: "below-icon",
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line, borderTopWidth: 1, height: tabBarHeight(fontScale, bottom, shown), paddingBottom: bottom },
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            ...(tab.hidden ? { href: null } : {}),
            title: tab.title,
            tabBarAccessibilityLabel: tab.badge ? `${tab.title}, ${tab.badge}` : tab.title,
            tabBarButtonTestID: tab.testID ?? `tab-${tab.name}`,
            tabBarIcon: ({ color }) => (
              <View>
                <Ionicons name={tab.icon} size={ICON} color={color} />
                {tab.badge ? (
                  <View testID={`badge-${tab.name}`} style={{ position: "absolute", top: -4, left: ICON - 9, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: colors.danger, borderWidth: 1.5, borderColor: colors.surface }}>
                    <Text variant="caption" maxFontSizeMultiplier={1} style={{ color: colors.surface, fontSize: 10, lineHeight: 13, fontWeight: "700" }}>{tab.badge > 9 ? "9+" : tab.badge}</Text>
                  </View>
                ) : null}
              </View>
            ),
            tabBarLabel: ({ color, focused }) => (
              <Text variant="caption" numberOfLines={1} maxFontSizeMultiplier={labelGrowth(shown)} style={{ color, fontWeight: focused ? "700" : "600"}}>{tab.title}</Text>
            ),
          }}
          listeners={{ tabPress: tick }}
        />
      ))}
    </Tabs>
  );
}
