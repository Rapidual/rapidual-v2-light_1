import type { ComponentProps } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useOps } from "@/store/manifest";
import { tabsFor, type TabName } from "@/lib/roles";
import { colors } from "@/theme/tokens";

const TABS: Record<TabName, { title: string; icon: ComponentProps<typeof Ionicons>["name"] }> = {
  manifest: { title: "Drive", icon: "navigate" },
  earnings: { title: "Earnings", icon: "wallet" },
  washhq: { title: "Intake", icon: "qr-code" },
  dispatch: { title: "Assign", icon: "people" },
  reports: { title: "Reports", icon: "flag" },
  account: { title: "Account", icon: "person" },
};

export default function TabsLayout() {
  const roles = useOps((s) => s.roles);
  const shown = tabsFor(roles);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.ink3,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
        tabBarLabelStyle: { fontSize: 11, lineHeight: 14, fontWeight: "600" },
      }}
    >
      {(Object.keys(TABS) as TabName[]).map((name) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: TABS[name].title,
            tabBarButtonTestID: `tab-${name}`,
            tabBarIcon: ({ color, size }) => <Ionicons name={TABS[name].icon} size={size} color={color} />,
            // Null takes the tab off the bar. The layout above also turns the address away.
            ...(shown.includes(name) ? {} : { href: null }),
          }}
        />
      ))}
    </Tabs>
  );
}
