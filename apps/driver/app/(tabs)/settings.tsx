import { Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NAV_APP_NAME, navAppsFor } from "@rapidual/driver-offline";
import { Button, Card, Text } from "@rapidual/ui";
import { useNavPref } from "@/store/navPref";
import { supabase } from "@/supabase";

export default function SettingsScreen() {
  const app = useNavPref((s) => s.app);
  const setApp = useNavPref((s) => s.setApp);
  return (
    <SafeAreaView className="flex-1 bg-bg px-4" edges={["top"]}>
      <Text variant="title1" className="mt-2">
        Settings
      </Text>
      <Card className="mt-4">
        <Text variant="headline">Preferred maps app</Text>
        <Text variant="footnote" className="mt-1 text-ink-2">
          One tap from a stop opens this app. Rapidual remembers it on this phone.
        </Text>
        <View className="mt-3" style={{ gap: 8 }}>
          {navAppsFor(Platform.OS).map((choice) => (
            <Button
              key={choice}
              title={NAV_APP_NAME[choice]}
              variant={app === choice ? "primary" : "secondary"}
              onPress={() => setApp(choice)}
            />
          ))}
        </View>
      </Card>
      <Button title="Sign out" variant="ghost" className="mt-6" onPress={() => void supabase.auth.signOut()} />
    </SafeAreaView>
  );
}
