import { View, Pressable, Share, Linking } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Card, Text } from "@rapidual/ui";
import { SUPPORT_PHONE, type OrderStage } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { callSupport } from "@/components/SupportCall";
import { orderStatusMessage, SAFETY_TIPS } from "@/lib/safety";

function Row({
  icon, title, subtitle, cta, label, onPress, disabled, tone = "orange",
}: {
  icon: keyof typeof Ionicons.glyphMap; title: string; subtitle: string; cta?: string; label?: string;
  onPress?: () => void; disabled?: boolean; tone?: "orange" | "danger";
}) {
  const color = tone === "danger" ? colors.danger : colors.orange;
  return (
    <View className="flex-row items-center py-2.5">
      <View className="w-10 h-10 rounded-xl bg-navy-600 items-center justify-center">
        <Ionicons name={icon} size={18} color={color} />
      </View>
      <View className="flex-1 ml-3">
        <Text className="text-ink font-semibold text-sm">{title}</Text>
        <Text variant="caption">{subtitle}</Text>
      </View>
      {cta ? (
        <Pressable
          onPress={onPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !!disabled }}
          className={`rounded-full px-3 py-1.5 ${disabled ? "bg-navy-600" : tone === "danger" ? "bg-danger" : "bg-orange-500"} active:opacity-80`}
        >
          <Text className={`text-xs font-bold ${disabled ? "text-ink-faint" : "text-white"}`}>{cta}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * The original web app's Safety & Security section.
 * Sharing goes through the phone's share sheet; calls open the phone's dialer.
 * Rapidual's servers send nothing.
 */
export function SafetySection({
  order,
}: {
  order: { id: string; stage: OrderStage; bags: number; driverName?: string | null } | null;
}) {
  const router = useRouter();

  const share = () => {
    if (!order) return;
    void Share.share({ message: orderStatusMessage(order) });
  };

  return (
    <Card className="mt-2">
      <View className="flex-row items-center mb-1">
        <Ionicons name="shield-checkmark" size={18} color={colors.success} />
        <Text variant="heading" className="text-base ml-2">Safety & Security</Text>
      </View>

      <Row
        icon="share-social"
        title="Share Order Status"
        subtitle={order ? "Send your order's progress to someone you trust" : "Available while an order is in progress"}
        cta="Share"
        onPress={share}
        disabled={!order}
      />
      <Row
        icon="navigate"
        title="Live Order Tracking"
        subtitle={order ? "See where your bags are right now" : "Available while an order is in progress"}
        cta="Track"
        onPress={() => order && router.push(`/track?id=${order.id}`)}
        disabled={!order}
      />
      <Row
        icon="alert-circle"
        title="Report a Problem"
        subtitle={order ? "Tell us what went wrong with this order" : "Open a past order to report a problem"}
        cta="Report"
        onPress={() => order && router.push(`/report/${order.id}`)}
        disabled={!order}
      />

      <View className="mt-2 pt-3 border-t border-navy-600/60">
        <Text variant="label" className="mb-1">Emergency Information</Text>
        <Row icon="call" title="Emergency" subtitle="911" cta="Call 911" tone="danger" onPress={() => void Linking.openURL("tel:911")} />
        <Row icon="call-outline" title="Rapidual Support" subtitle={SUPPORT_PHONE} cta="Call" label={`Call Rapidual support, ${SUPPORT_PHONE}`} onPress={callSupport} />
      </View>

      <View className="mt-2 pt-3 border-t border-navy-600/60">
        <Text variant="label" className="mb-1.5">Safety Tips</Text>
        {SAFETY_TIPS.map((t) => (
          <View key={t} className="flex-row items-start py-1">
            <Ionicons name="checkmark-circle" size={14} color={colors.success} style={{ marginTop: 2 }} />
            <Text variant="caption" className="flex-1 ml-2">{t}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}
