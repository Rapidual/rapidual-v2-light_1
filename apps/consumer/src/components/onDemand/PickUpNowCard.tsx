import { useCallback } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Card, Text, useTheme } from "@rapidual/ui";
import { useActiveJob, useOnDemandStatus } from "@/hooks/useOnDemand";
import { WAITING } from "@/data/onDemand";
import { liveCopy, onDemandPrice, usd } from "./copy";

/**
 * On Home, only where a driver can really be asked for, or while one is on the
 * way. Everywhere else it draws nothing, and Home stays exactly as it was.
 */
export function PickUpNowCard({ addressId, bags, style }: { addressId: string | null; bags: number; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { status, refresh } = useOnDemandStatus(addressId);
  const { job, driver, refresh: refreshJob } = useActiveJob();
  useFocusEffect(useCallback(() => { void refresh(); void refreshJob(); }, [refresh, refreshJob]));

  const active = job && WAITING.includes(job.state) ? job : null;
  if (!active && !status?.open) return null;
  const terms = status?.open ? status.terms : null;
  const count = terms ? Math.min(terms.maxBags, Math.max(terms.minBags, bags)) : bags;
  const title = active ? liveCopy(active, driver).title : "Pick up now";
  const detail = active || !terms ? "See your pickup" : `A driver comes to you. From ${usd(onDemandPrice(terms.minBags, terms, "scheduled").totalCents)}.`;
  return (
    <Pressable
      testID={active ? "home-active-pickup" : "home-pickup-now"}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      onPress={() => router.push(active ? "/pickup-now" : { pathname: "/pickup-now", params: { bags: String(count) } })}
      className="active:opacity-90"
      style={style}
    >
      <Card elevated className="flex-row items-center">
        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={active ? "car" : "flash"} size={24} color={colors.onPrimary} />
        </View>
        <View className="flex-1 mx-3">
          <Text variant="headline">{title}</Text>
          <Text variant="footnote" className="mt-0.5">{detail}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.ink3} />
      </Card>
    </Pressable>
  );
}
