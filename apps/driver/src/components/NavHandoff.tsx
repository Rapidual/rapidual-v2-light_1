import { Platform, View } from "react-native";
import { NAV_APP_NAME, navAppsFor, type NavPlace } from "@rapidual/driver-offline";
import { Button, Text } from "@rapidual/ui";
import { handoffNavigation } from "../nav/open";
import { useNavPref } from "../store/navPref";

export function NavHandoff({ place, onOpen }: { place: NavPlace; onOpen?: () => void }) {
  const preferred = useNavPref((s) => s.app);
  const apps = navAppsFor(Platform.OS);
  return (
    <View className="mb-3" style={{ gap: 8 }}>
      <Button
        title={`Navigate in ${NAV_APP_NAME[preferred]}`}
        testID="nav-preferred"
        onPress={() => {
          onOpen?.();
          void handoffNavigation(place, preferred);
        }}
      />
      <View className="flex-row" style={{ gap: 8 }}>
        {apps.map((app) => (
          <Button
            key={app}
            title={NAV_APP_NAME[app]}
            testID={`nav-${app}`}
            variant="secondary"
            size="md"
            className="flex-1"
            onPress={() => {
              onOpen?.();
              void handoffNavigation(place, app);
            }}
          />
        ))}
      </View>
      <Text variant="caption" className="text-ink-3">
        Opens {NAV_APP_NAME[preferred]} when it's installed. Otherwise Rapidual tries the next app, then a maps page.
      </Text>
    </View>
  );
}
