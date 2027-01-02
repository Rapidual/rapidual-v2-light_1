import { useCallback, useState } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { dayLabel, yearDayLabel } from "@rapidual/shared";
import { BottomSheet, Button, Card, ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { openPage } from "@/lib/reach";
import { Figure, Figures } from "@/admin/parts";
import { headline, milesOf, poundsOf, refreshStory, useStory, type Story, type Trip } from "./story";

/** Home: what sharing the trip has really saved, theirs first. An estimate says it's one, and only shows when nothing is measured yet. */
export function ImpactCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const s = useStory();
  const [open, setOpen] = useState(false);
  useFocusEffect(useCallback(() => { void refreshStory(); }, []));
  if (!s.on) return null;
  const { title, body } = headline(s), all = s.everyone && s.everyone.miles !== null && s.everyone.miles > 0 ? `Orange County so far: ${milesOf(s.everyone.miles)} not driven` : null;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={[`Your impact. ${title}`, body, all].filter(Boolean).join(". ")} accessibilityHint="Shows the trips behind it" testID="impact-card" className="active:opacity-90" style={style}>
        <Card elevated>
          <View className="flex-row items-center">
            <Ionicons name="leaf" size={20} color={colors.primary} />
            <Text variant="subhead" className="ml-2 flex-1">Your impact</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
          </View>
          <Text variant="title2" className="mt-2" testID="impact-title">{title}</Text>
          <Text variant="body" className="mt-1">{body}</Text>
          {s.miles !== null && s.miles > 0 ? (
            <View className="mt-4"><Figures>
              <Figure label="Shared trips" value={String(s.trips)} testID="impact-trips" />
              <Figure label="Pounds of CO₂ avoided" value={s.co2Kg !== null ? poundsOf(s.co2Kg) : "–"} testID="impact-co2" />
            </Figures></View>
          ) : s.miles === null && s.estimate && s.estimate.miles > 0 ? (
            <View className="mt-4"><Figures>
              <Figure label="Shared trips" value={String(s.trips)} testID="impact-trips" />
              <Figure label="Pounds of CO₂, estimated" value={s.estimate.co2Kg !== null ? `About ${poundsOf(s.estimate.co2Kg)}` : "–"} testID="impact-co2" />
            </Figures></View>
          ) : null}
          {all ? <Text variant="footnote" className="mt-3" testID="impact-everyone">{all}</Text> : null}
        </Card>
      </Pressable>
      <BottomSheet open={open} onClose={() => setOpen(false)} closeLabel="Close" testID="impact" footer={<Button title="Done" onPress={() => setOpen(false)} testID="impact-done" />}><Detail s={s} onClose={() => setOpen(false)} /></BottomSheet>
    </>
  );
}

const STATE: Record<Exclude<Trip["state"], "measured" | "estimated">, string> = { waiting: "Measured tonight", unmeasured: "Couldn't be measured", no_address: "Miles coming soon" };
function Detail({ s, onClose }: { s: Story; onClose: () => void }) {
  const router = useRouter();
  const e = s.everyone;
  return (
    <View testID="impact-detail">
      <Text variant="title" accessibilityRole="header">Your impact</Text>
      {s.trips === 0 ? (
        <>
          <Text variant="body" className="mt-2">Most deliveries are one van for one thing. Ours can bring a store order on the same trip as your laundry, so the second van never leaves.</Text>
          <Button title="See the stores" className="mt-4" onPress={() => { onClose(); router.push("/(tabs)/marketplace"); }} testID="impact-stores" />
        </>
      ) : (
        <>
          <View className="mt-4"><Figures>
            <Figure label="Shared trips" value={String(s.trips)} />
            <Figure label="Miles not driven" value={s.miles !== null ? s.miles.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "–"} />
            <Figure label="Pounds of CO₂ avoided" value={s.co2Kg !== null ? poundsOf(s.co2Kg) : "–"} />
          </Figures></View>
          {s.estimate ? <Text variant="footnote" className="mt-3" testID="impact-estimate">{`${s.estimate.trips} ${s.estimate.trips === 1 ? "trip is" : "trips are"} an estimate for now, about ${milesOf(s.estimate.miles)}. ${s.estimate.trips === 1 ? "It isn't" : "They aren't"} in the miles above.`}</Text> : null}
          <Text variant="heading" accessibilityRole="header" className="mt-6 mb-3">Your shared trips</Text>
          <ListGroup>{s.list.map((t) => <ListRow key={t.day} testID={`impact-trip-${t.day}`} title={dayLabel(t.day)} detail={t.stores > 0 ? `With ${t.stores} store ${t.stores === 1 ? "pickup" : "pickups"}` : "With a store order"} value={t.miles === null ? undefined : t.state === "estimated" ? `About ${milesOf(t.miles)}` : milesOf(t.miles)} {...(t.state === "measured" ? {} : { detail: t.state === "estimated" ? "Estimate" : STATE[t.state] })} />)}</ListGroup>
          {s.trips > s.list.length ? <Text variant="footnote" className="mt-2">{`The latest ${s.list.length} of ${s.trips}.`}</Text> : null}
        </>
      )}
      <Text variant="heading" accessibilityRole="header" className="mt-6 mb-2">Everyone in Orange County</Text>
      {e ? (
        <View testID="impact-all">
          <Figures>
            <Figure label="Shared trips" value={e.trips.toLocaleString("en-US")} />
            <Figure label="Miles not driven" value={e.miles !== null ? e.miles.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "–"} />
            <Figure label="Pounds of CO₂ avoided" value={e.co2Kg !== null ? Math.round(e.co2Kg * 2.20462).toLocaleString("en-US") : "–"} />
          </Figures>
          <Text variant="footnote" className="mt-3">{`Since ${yearDayLabel(e.since)}.${e.waiting > 0 ? ` ${e.waiting} ${e.waiting === 1 ? "trip isn't" : "trips aren't"} measured, so ${e.waiting === 1 ? "its" : "their"} miles aren't in here.` : ""}`}</Text>
        </View>
      ) : <Text variant="body" testID="impact-all-soon">{`We'll show it once ${s.needs} households have shared a trip.`}</Text>}
      <Text variant="heading" accessibilityRole="header" className="mt-6 mb-2">Where the numbers come from</Text>
      <Text variant="body">After a route is done, we measure it on real roads. Then we measure the laundry stops alone and the store stops alone. The difference is what sharing saved. Your part is your stops out of all the stops that day. If sharing was longer, that counts too.</Text>
      {s.estimate ? <Text variant="body" className="mt-2">When the map service doesn't answer, we estimate: a straight line between each stop, and 30% more for real streets. We say it's an estimate, and it's never in Orange County's total.</Text> : null}
      <Text variant="body" className="mt-2">{`CO₂ is ${s.grams} grams for each mile, from the EPA.`}</Text>
      {s.sourceUrl ? <Button title="See the EPA's number" variant="ghost" size="md" className="mt-2" onPress={() => openPage(s.sourceUrl)} testID="impact-source" /> : null}
    </View>
  );
}
