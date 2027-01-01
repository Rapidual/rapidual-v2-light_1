import { useCallback, useState } from "react";
import { Pressable, Share, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Button, Card, EmptyState, Input, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { PriceLine } from "@/components/OrderRows";
import { fetchNeighborLink, fetchReferral, sendFriendCode, type Referral } from "@/data/referral";
import { useGoBack } from "@/hooks/useGoBack";
import { success } from "@/lib/haptics";
import { usePromo } from "@/store/promo";

const money = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/** Every amount and count here is the server's. While friend codes are off, it says so. */
export default function Refer() {
  const router = useRouter();
  const { colors } = useTheme();
  const goBack = useGoBack("/(tabs)/profile");
  const [r, setR] = useState<Referral | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  // A neighbor's link can bring the code with it.
  const { code: sent } = useLocalSearchParams<{ code?: string }>();
  const [typed, setTyped] = useState(typeof sent === "string" ? sent.slice(0, 12).toUpperCase() : "");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => {
    setFailed(false);
    void fetchReferral().then((next) => { if (next === undefined) return setFailed(true); setR(next); if (next) void fetchNeighborLink().then(setLink); });
  }, []);
  useFocusEffect(load);

  const use = async () => {
    setBusy(true);
    const done = await sendFriendCode(typed);
    setBusy(false);
    setSaid(done.ok ? { ok: true, text: `You have ${money(done.cents)} off your first pickup.` } : { ok: false, text: done.message });
    if (!done.ok) return;
    success();
    void usePromo.getState().hydrateOffers();
    load();
  };

  const ready = r?.credits.filter((c) => !c.used) ?? [];
  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title" accessibilityRole="header" className="flex-1">Share with a neighbor</Text>
      </View>
      {r === undefined ? <LoadState status={failed ? "error" : "loading"} what="your code" onRetry={load} testID="refer" /> : r === null ? (
        <EmptyState testID="refer-off" icon={<Ionicons name="gift-outline" size={32} color={colors.ink3} />} title="Neighbor codes aren't open yet" body="Yours will show here when neighbors can use it." action={{ label: "Done", onPress: goBack }} />
      ) : (
        <View testID="refer-screen">
          <Card elevated>
            <Text variant="title2">Give {money(r.friendCents)}, get {money(r.creditCents)}</Text>
            <Text variant="body" className="mt-2">They get {money(r.friendCents)} off their first pickup. You get {money(r.creditCents)} once their first laundry is home and paid for. The more of your street we pick up, the less we drive.</Text>
            <View className="mt-4 rounded-2xl bg-surface-2 items-center py-4 px-3">
              <Text variant="footnote">Your code</Text>
              <Text variant="title" selectable testID="refer-code" accessibilityLabel={`Your code, ${r.code.split("").join(" ")}`} style={{ letterSpacing: 4, fontVariant: ["tabular-nums"] }}>{r.code}</Text>
            </View>
            <Button title="Send it" className="mt-4" testID="refer-share" onPress={() => { void Share.share({ message: `Try Rapidual for laundry pickup. Use my code ${r.code} for ${money(r.friendCents)} off your first pickup.${link ? ` ${link}` : ""}` }).catch(() => undefined); }} />
          </Card>
          {r.joined > 0 ? (
            <Card className="mt-4" testID="refer-progress">
              <PriceLine label={r.joined === 1 ? "1 neighbor joined" : `${r.joined} neighbors joined`} value={`${money(r.earnedCents)} earned`} />
            </Card>
          ) : null}
          {ready.length > 0 ? (
            <Card className="mt-4" testID="refer-credits">
              <Text variant="headline">{money(ready.reduce((sum, c) => sum + c.cents, 0))} to use</Text>
              <Text variant="footnote" className="mt-1">{ready.length === 1 ? "Use it on your next pickup." : "One credit for each pickup."}</Text>
              <Button title="Use it now" variant="secondary" className="mt-3" testID="refer-use" onPress={() => { void usePromo.getState().apply(ready[ready.length - 1]!.code); router.push("/(tabs)"); }} />
            </Card>
          ) : null}
          {r.canUseCode || said?.ok ? (
            <Card className="mt-4" testID="refer-enter">
              <Text variant="headline">Have a neighbor's code?</Text>
              {said?.ok ? null : (
                <>
                  <Input className="mt-3" label="Their code" value={typed} onChangeText={(v) => { setTyped(v); setSaid(null); }} autoCapitalize="characters" autoCorrect={false} maxLength={12} testID="refer-typed" />
                  <Button title="Use it" variant="secondary" className="mt-3" loading={busy} disabled={typed.trim().length === 0} onPress={() => void use()} testID="refer-enter-go" />
                </>
              )}
              {said ? <Text variant="body" className={`mt-3 ${said.ok ? "" : "text-danger"}`} accessibilityRole="alert" testID="refer-said">{said.text}</Text> : null}
            </Card>
          ) : null}
        </View>
      )}
    </Screen>
  );
}
