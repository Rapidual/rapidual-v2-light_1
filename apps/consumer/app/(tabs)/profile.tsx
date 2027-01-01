import { useCallback, useState } from "react";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Card, ListGroup, ListRow, Text } from "@rapidual/ui";
import { bagTierCents, currency } from "@rapidual/utils";
import { useFocusEffect, useRouter } from "expo-router";
import { AccountScreen, type AccountRow } from "@/components/account/AccountScreen";
import { useDriverApplication } from "@/hooks/useDriverApplication";
import { useDelight } from "@/lib/delight";
import { useImpact } from "@/store/impact";
import { useLoyalty } from "@/store/loyalty";
import { fetchApplyOpen } from "@/partner/data";
import { useRoles } from "@/store/roles";
import { useAutopilotOn } from "@/autopilot/data";
import { useColors } from "@/theme/tokens";

const ROWS: readonly AccountRow[] = [
  { icon: "person-circle", label: "Your details", href: "/my-details" },
  { icon: "star", label: "Rapid Points", href: "/rewards" },
  { icon: "repeat", label: "Usual pickup day", href: "/recurring" },
  { icon: "time", label: "Order history", href: "/(tabs)/activity" },
  { icon: "card", label: "Payment methods", href: "/payment-methods" },
  { icon: "location", label: "Addresses", href: "/addresses" },
];

const REFER: AccountRow = { icon: "gift", label: "Share with a neighbor", href: "/refer", testID: "account-refer" };

export default function Profile() {
  const colors = useColors();
  const router = useRouter();
  // Shows once friend codes are open, with both amounts set.
  const friends = useDelight("referrals");
  const weekly = useAutopilotOn((s) => s.on);
  const drives = useRoles((s) => s.roles.driver);
  const { application: mine, open } = useDriverApplication();
  // Nothing shows until the server says applications are open, or this person already has one.
  const offerDriving = !drives && (mine ? mine.status !== "declined" : open);
  // Nothing shows until the server says stores can apply. Someone with a store has it in the mode switch.
  const hasStore = useRoles((s) => s.roles.partner === true);
  const [sellOpen, setSellOpen] = useState(false);
  useFocusEffect(useCallback(() => { void fetchApplyOpen().then((is) => setSellOpen(is === true)); }, []));
  const points = useLoyalty((s) => s.points);
  const status = useImpact((s) => s.status);
  const bagsWashed = useImpact((s) => s.snapshot?.bagsWashed);
  let impactLine = "Couldn't load your impact.";
  if (status === "loading") impactLine = "Loading your impact.";
  else if (status === "ready" && bagsWashed != null) {
    impactLine = bagsWashed > 0
      ? `${bagsWashed} bag${bagsWashed === 1 ? "" : "s"} washed at WashHQ`
      : "No counted bags yet";
  }

  return (
    <AccountScreen
      mode="customer"
      rows={[...(friends ? [REFER] : []), ...ROWS.filter((row) => points || row.label !== "Rapid Points").map((row) => (weekly && row.href === "/recurring" ? { ...row, label: "Weekly pickups", testID: "account-weekly" } : row))]}
      footer={`${currency(bagTierCents(1) / 100).replace(".00", "")} a bag, down to ${currency(bagTierCents(5) / 100).replace(".00", "")} with more bags`}
      badge={!points ? null : (
        <View className="items-end">
          <Text variant="heading" className="text-primary">{points.toLocaleString()}</Text>
          <Text variant="caption">points</Text>
        </View>
      )}
    >
      {offerDriving ? (
        <ListGroup className="mt-3" testID="account-drive">
          <ListRow
            testID="account-become-driver"
            title="Drive with Rapidual"
            detail={mine?.status === "submitted" ? "We're reviewing your application" : mine?.status === "needs_changes" ? "Your application needs a change" : mine ? "Finish your application" : "Apply here"}
            icon={<View className="w-10 h-10 rounded-full bg-primary items-center justify-center"><Ionicons name="car" size={20} color={colors.onPrimary} /></View>}
            trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
            onPress={() => router.push("/become-a-driver")}
          />
        </ListGroup>
      ) : null}
      {sellOpen && !hasStore ? (
        <ListGroup className="mt-3" testID="account-sell">
          <ListRow
            testID="account-sell-row"
            title="Sell with Rapidual"
            detail="For local stores"
            icon={<View className="w-10 h-10 rounded-full bg-primary items-center justify-center"><Ionicons name="storefront" size={20} color={colors.onPrimary} /></View>}
            trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
            onPress={() => router.push("/sell")}
          />
        </ListGroup>
      ) : null}
      <Pressable onPress={() => router.push("/impact")} accessibilityRole="button" accessibilityLabel="Your impact" testID="account-impact" className="active:opacity-80">
        <Card className="mt-3 flex-row items-center">
          <View className="w-11 h-11 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="leaf" size={20} color={colors.success} />
          </View>
          <View className="flex-1 ml-3">
            <Text variant="heading" className="text-base">Your impact</Text>
            <Text variant="footnote" className="mt-0.5">{impactLine}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
        </Card>
      </Pressable>
    </AccountScreen>
  );
}
