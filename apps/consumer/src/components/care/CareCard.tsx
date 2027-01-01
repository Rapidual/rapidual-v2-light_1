import { useCallback, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { clockLabel, dayLabel, relativeDayLabel } from "@rapidual/shared";
import { ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { fetchCare, type Care } from "@/data/care";
import { useCare } from "@/lib/care";

export const usd = (c: number) => (c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`);
/** "tomorrow at 4:10 PM" */
export function untilLabel(iso: string, now = new Date()): string {
  const day = relativeDayLabel(iso, now);
  return `${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : day} at ${clockLabel(iso)}`;
}

/** What's happening with something they already asked for, in one line each. */
export function careNews(c: Care): string[] {
  const out: string[] = [];
  if (c.rewash) out.push(c.rewash.delivered ? "Your free rewash is home." : `Your free rewash is booked${c.rewash.scheduledFor ? ` for ${dayLabel(c.rewash.scheduledFor)}` : ""}.`);
  if (c.refund) out.push(c.refund.open ? "You asked for a full refund. We're looking at it." : c.refund.answer ?? "Your refund is on its way.");
  for (const d of c.damage) out.push(d.open ? `We're looking at your claim for the ${d.item}.${d.paidCents > 0 ? ` ${usd(d.paidCents)} is already on its way.` : ""}` : d.answer ?? `We paid you ${usd(d.paidCents)} for the ${d.item}.`);
  return out;
}

/** What the server will do for this order. Null while it's off, before it's home, or until it answers. */
export function useOrderCare(orderId: string): Care | null {
  const on = useCare("enabled");
  const [care, setCare] = useState<Care | null>(null);
  useFocusEffect(useCallback(() => {
    if (!on) return;
    let current = true;
    void fetchCare(orderId).then((c) => { if (current && c !== undefined) setCare(c); });
    return () => { current = false; };
  }, [on, orderId]));
  return on && care?.homeAt ? care : null;
}

/** On "Report a problem", for laundry that came home. Only what the server will really do for this order, today. */
export function CareCard({ orderId, care }: { orderId: string; care: Care | null }) {
  const router = useRouter();
  const { colors } = useTheme();
  if (!care) return null;
  const news = careNews(care), any = care.canRewash || care.canRefund || care.canClaimDamage;
  if (!any && news.length === 0) return null;
  const go = (kind: string) => () => router.push({ pathname: "/make-right/[id]", params: { id: orderId, kind } });
  const icon = (name: keyof typeof Ionicons.glyphMap) => <Ionicons name={name} size={20} color={colors.ink2} />;
  const more = <Ionicons name="chevron-forward" size={18} color={colors.ink3} />;
  return (
    <View className="mb-6" testID="care">
      {news.map((line) => <Text key={line} variant="body" className="mb-3" testID="care-news">{line}</Text>)}
      {any ? <Text variant="heading" accessibilityRole="header" className="mb-3">We'll make it right</Text> : null}
      {any ? (
        <ListGroup>
          {care.canRewash ? <ListRow testID="care-rewash" title="Wash it again, free" detail="We pick it up and bring it back" icon={icon("refresh")} trailing={more} onPress={go("rewash")} /> : null}
          {care.canRefund ? <ListRow testID="care-refund" title={`Refund all of it, ${usd(care.refundCents)}`} detail="If it isn't clean enough" icon={icon("card")} trailing={more} onPress={go("refund")} /> : null}
          {care.canClaimDamage ? <ListRow testID="care-damage" title="Something was damaged" detail={`We cover up to ${usd(care.damageLeftCents)}`} icon={icon("alert-circle")} trailing={more} onPress={go("damage")} /> : null}
        </ListGroup>
      ) : null}
      {care.until && (care.canRewash || care.canRefund) ? <Text variant="footnote" className="mt-2" testID="care-until">{care.canRewash && care.canRefund ? "A rewash or a refund is" : care.canRewash ? "A rewash is" : "A refund is"} open until {untilLabel(care.until)}.</Text> : null}
    </View>
  );
}
