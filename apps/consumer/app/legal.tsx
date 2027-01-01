import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { LEGAL_LINKS } from "@rapidual/shared";
import { ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { useGoBack } from "@/hooks/useGoBack";

export default function Legal() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);
  const open = (url: string) => {
    setFailed(null);
    Linking.openURL(url).catch(() => setFailed(url));
  };
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-5">
        <Pressable
          testID="legal-back"
          accessibilityRole="button"
          accessibilityLabel="Back to account"
          onPress={goBack}
          style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title">Legal</Text>
      </View>
      <ListGroup>
        {LEGAL_LINKS.map((link) => (
          <ListRow
            key={link.id}
            testID={`legal-${link.id}`}
            role="link"
            title={link.label}
            icon={<Ionicons name={link.id === "support" ? "help-circle" : "document-text"} size={20} color={colors.inkMuted} />}
            trailing={<Ionicons name="open-outline" size={18} color={colors.inkFaint} />}
            onPress={() => open(link.url)}
          />
        ))}
      </ListGroup>
      {failed ? (
        <Text testID="legal-failed" variant="caption" className="mt-3" accessibilityRole="alert">
          {`Couldn't open the page. Go to ${failed.replace("https://", "")} in your browser.`}
        </Text>
      ) : null}
      <ListGroup className="mt-5">
        <ListRow
          testID="delete-account-legal-row"
          title="Delete account"
          icon={<Ionicons name="trash" size={20} color={colors.danger} />}
          trailing={<Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />}
          onPress={() => router.push("/delete-account")}
        />
      </ListGroup>
    </Screen>
  );
}
