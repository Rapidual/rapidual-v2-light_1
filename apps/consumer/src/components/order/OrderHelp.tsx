import { Linking, Share } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { SUPPORT_PHONE, type OrderStage } from "@rapidual/shared";
import { callSupport } from "@/components/SupportCall";
import { useSwitch } from "@/lib/switches";
import { orderStatusMessage } from "@/lib/safety";

/** Help and safety for one order. Sharing uses the phone's own share sheet, and calls use its dialer. Rapidual sends nothing. */
export function OrderHelp({ order }: { order: { id: string; stage: OrderStage; bags: number; driverName?: string | null } }) {
  const router = useRouter();
  const { colors } = useTheme();
  const helpOn = useSwitch("order_help");
  const icon = (name: keyof typeof Ionicons.glyphMap, color: string = colors.ink2) => <Ionicons name={name} size={20} color={color} />;
  const more = icon("chevron-forward", colors.ink3);
  return (
    <>
      <Text variant="heading" accessibilityRole="header" className="mt-7 mb-3">Help and safety</Text>
      <ListGroup testID="order-help">
        <ListRow
          testID="order-share"
          title="Share this order's status"
          detail="Send it to someone you trust"
          icon={icon("share-social")}
          trailing={more}
          onPress={() => { Share.share({ message: orderStatusMessage(order) }).catch(() => undefined); }}
        />
        {helpOn ? <ListRow testID="order-ask" title="Ask about this order" detail="A new gate code, your laundry, or anything else" icon={icon("chatbubble-ellipses")} trailing={more} onPress={() => router.push(`/help/${order.id}`)} /> : null}
        <ListRow testID="order-report" title="Report a problem" icon={icon("alert-circle")} trailing={more} onPress={() => router.push(`/report/${order.id}`)} />
        <ListRow testID="order-support" role="link" title="Call support" value={SUPPORT_PHONE} icon={icon("call")} onPress={callSupport} />
        <ListRow testID="order-911" role="link" title="Emergency? Call 911" icon={icon("warning", colors.danger)} trailing={more} onPress={() => { Linking.openURL("tel:911").catch(() => undefined); }} />
      </ListGroup>
      <Text variant="footnote" className="mt-3">Your driver never needs to come inside. Leave your bags at the door.</Text>
    </>
  );
}
