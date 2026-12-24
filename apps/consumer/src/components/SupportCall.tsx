import { Linking, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** Opens the dialer. The number stays on screen, so a device that can't call still shows it. */
export const callSupport = () => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); };

/** Tap-to-call line for screens where a customer may be stuck. */
export function SupportCall({ lead = "Need help now?", testID = "support-call" }: { lead?: string; testID?: string }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={callSupport}
      accessibilityRole="link"
      accessibilityLabel={`${lead} Call Rapidual support, ${SUPPORT_PHONE}`}
      testID={testID}
      style={{ minHeight: 44 }}
      className="flex-row items-center justify-center mt-3 active:opacity-70"
    >
      <Ionicons name="call" size={16} color={colors.primary} />
      <Text variant="label" className="ml-2">{lead} </Text>
      <Text variant="label" style={{ color: colors.primary, fontWeight: "700" }}>{`Call ${SUPPORT_PHONE}`}</Text>
    </Pressable>
  );
}
