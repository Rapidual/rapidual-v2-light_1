import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card, Button } from "@rapidual/ui";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { useRouter, type Href } from "expo-router";
import { useSession } from "@/store/session";
import { useLoyalty } from "@/store/loyalty";
import { useImpact } from "@/store/impact";
import { signOut } from "@/lib/auth";
import { ModeSwitch } from "@/components/ModeSwitch";
import { callSupport } from "@/components/SupportCall";
import { useAddressDraft } from "@/store/addressDraft";

const ROWS: { icon: keyof typeof Ionicons.glyphMap; label: string; href?: Href }[] = [
  { icon: "star", label: "Rapid Points", href: "/rewards" },
  { icon: "repeat", label: "Usual pickup day", href: "/recurring" },
  { icon: "time", label: "Order history", href: "/(tabs)/activity" },
  { icon: "card", label: "Payment methods", href: "/payment-methods" },
  { icon: "notifications", label: "Notifications", href: "/notifications" },
  { icon: "location", label: "Addresses", href: "/address/search" },
  { icon: "document-text", label: "Legal", href: "/legal" },
];

export default function Profile() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const points = useLoyalty((s) => s.points);
  const status = useImpact((s) => s.status);
  const bagsWashed = useImpact((s) => s.snapshot?.bagsWashed);
  const name = (user?.user_metadata?.full_name as string | undefined) ?? user?.email ?? "Your account";
  let impactLine = "Couldn't load your impact.";
  if (status === "loading") impactLine = "Loading your impact.";
  else if (status === "ready" && bagsWashed != null) {
    impactLine = bagsWashed > 0
      ? `${bagsWashed} bag${bagsWashed === 1 ? "" : "s"} washed at WashHQ`
      : "No counted bags yet";
  }

  return (
    <Screen scroll>
      <Text variant="title" className="pt-2 mb-5">Profile</Text>

      <Card elevated className="flex-row items-center">
        <View className="w-14 h-14 rounded-full bg-primary/15 items-center justify-center">
          <Text variant="title" className="text-primary">{name.charAt(0).toUpperCase()}</Text>
        </View>
        <View className="flex-1 ml-4">
          <Text variant="heading">{name}</Text>
          <Text variant="caption" className="mt-0.5">{user?.email}</Text>
        </View>
        {points === null ? null : (
          <View className="items-end">
            <Text variant="heading" className="text-primary">{points.toLocaleString()}</Text>
            <Text variant="caption">points</Text>
          </View>
        )}
      </Card>

      <View className="mt-3"><ModeSwitch current="customer" /></View>

      <Pressable onPress={() => router.push("/impact")} accessibilityRole="button" accessibilityLabel="Your impact" testID="account-impact" className="active:opacity-80">
        <Card className="mt-3 flex-row items-center">
          <View className="w-11 h-11 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="leaf" size={20} color={colors.success} />
          </View>
          <View className="flex-1 ml-3">
            <Text variant="heading" className="text-base">Your impact</Text>
            <Text variant="caption" className="mt-0.5">{impactLine}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
        </Card>
      </Pressable>

      <View className="mt-3 rounded-2xl bg-navy-700 border border-navy-600/60 overflow-hidden">
        {ROWS.map((r, i) => (
          <Pressable
            key={r.label}
            testID={r.label === "Legal" ? "account-legal-row" : undefined}
            accessibilityRole="button"
            accessibilityLabel={r.label}
            disabled={!r.href}
            onPress={() => {
              if (r.label === "Addresses") useAddressDraft.getState().begin("home");
              if (r.href) router.push(r.href);
            }}
            style={{ minHeight: 44 }}
            className={`flex-row items-center px-4 py-4 active:bg-navy-600/40 ${i > 0 ? "border-t border-navy-600/60" : ""}`}
          >
            <Ionicons name={r.icon} size={20} color={colors.inkMuted} />
            <Text variant="body" className="flex-1 ml-3">{r.label}</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </Pressable>
        ))}
        <Pressable
          testID="account-support"
          accessibilityRole="link"
          accessibilityLabel={`Call support, ${SUPPORT_PHONE}`}
          onPress={callSupport}
          style={{ minHeight: 44 }}
          className="flex-row items-center px-4 py-4 border-t border-navy-600/60 active:bg-navy-600/40"
        >
          <Ionicons name="call" size={20} color={colors.inkMuted} />
          <Text variant="body" className="flex-1 ml-3">Call support</Text>
          <Text variant="body" className="text-primary">{SUPPORT_PHONE}</Text>
        </Pressable>
      </View>

      <Button title="Sign out" variant="secondary" className="mt-6" onPress={() => signOut()} />
      <Text variant="caption" className="text-center mt-3">Introductory pricing · $7 per bag.</Text>
    </Screen>
  );
}
