import { Linking, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SUPPORT_HOURS, SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { Text, useLargeText } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** Opens the dialer. The number stays on screen, so a device that can't call still shows it. */
export const callSupport = () => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); };

/** Tap-to-call line for screens where a customer may be stuck. */
export function SupportCall({ lead = "Need help now?", testID = "support-call" }: { lead?: string; testID?: string }) {
  const colors = useColors();
  const stacked = useLargeText();
  return (
    <Pressable
      onPress={callSupport}
      accessibilityRole="link"
      accessibilityLabel={`${lead} Call Rapidual support, ${SUPPORT_PHONE}. ${SUPPORT_HOURS}`}
      testID={testID}
      style={{ minHeight: 44 }}
      className="items-center justify-center mt-3 active:opacity-70"
    >
      {/* A long lead drops the number to its own line. The number itself never splits. */}
      <View className={`${stacked ? "" : "flex-row flex-wrap "}items-center justify-center`}>
        <Text variant="label" className="text-center">{stacked ? lead : `${lead}  `}</Text>
        <View className={`${stacked ? "" : "flex-row "}items-center`}>
          <Ionicons name="call" size={16} color={colors.primary} />
          <Text variant="label" className={stacked ? "text-center" : "ml-1.5"} style={{ color: colors.primary, fontWeight: "700" }}>{`Call ${SUPPORT_PHONE}`}</Text>
        </View>
      </View>
      <Text variant="footnote" className="text-center">{SUPPORT_HOURS}</Text>
    </Pressable>
  );
}
