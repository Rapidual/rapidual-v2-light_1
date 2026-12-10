import { useEffect, useState } from "react";
import { View, Pressable, TextInput, AccessibilityInfo } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card, Button } from "@rapidual/ui";
import { useRouter, useLocalSearchParams } from "expo-router";
import { colors } from "@/theme/tokens";
import { useLoyalty } from "@/store/loyalty";
import { submitRating } from "@/data/repo";
import { presentTipPayment } from "@/lib/payments";

function Stars({ value, onChange, testID }: { value: number; onChange: (n: number) => void; testID: string }) {
  return (
    <View className="flex-row gap-2 mt-3">
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} onPress={() => onChange(n)} accessibilityRole="button" accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`} accessibilityState={{ selected: n <= value }} testID={`${testID}-${n}`} className="items-center justify-center" style={{ width: 44, height: 44 }}>
          <Ionicons name={n <= value ? "star" : "star-outline"} size={36} color={n <= value ? colors.primary : colors.ink3} />
        </Pressable>
      ))}
    </View>
  );
}

export default function RateOrder() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const earn = useLoyalty((s) => s.earn);
  const [driver, setDriver] = useState(0);
  const [experience, setExperience] = useState(0);
  const [comments, setComments] = useState("");
  const [tip, setTip] = useState(0);
  const [done, setDone] = useState(false);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (err) AccessibilityInfo.announceForAccessibility(err);
  }, [err]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    if (tip > 0) {
      const pay = await presentTipPayment(String(id), tip * 100); // real charge when live
      if (!pay.ok) {
        setErr(pay.message);
        setBusy(false);
        return;
      }
    }
    void submitRating(String(id), { driver, timeliness: experience || driver, quality: experience || driver, tipCents: tip * 100, comments });
    earn(50, "review");
    setBusy(false);
    setDone(true);
    setTimeout(() => router.back(), 1100);
  };

  if (done) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
          </View>
          <Text variant="title" className="mt-4">Thanks for the rating!</Text>
          <Text variant="label" className="mt-1">You earned 50 Rapid Points 🎉</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <View className="flex-row items-center justify-between pt-2 mb-4">
        <Text variant="title">Rate Your Experience</Text>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" testID="rate-close"><Ionicons name="close" size={26} color={colors.ink2} /></Pressable>
      </View>
      {id ? <Text variant="caption" className="-mt-2 mb-4">Order {String(id)}</Text> : null}

      <Card>
        <Text variant="heading" className="text-base">How was your driver's service?</Text>
        <Stars value={driver} onChange={setDriver} testID="rate-driver" />
      </Card>

      <Card className="mt-3">
        <Text variant="heading" className="text-base">How was your experience with Rapidual?</Text>
        <Stars value={experience} onChange={setExperience} testID="rate-experience" />
      </Card>

      <Card className="mt-3">
        <Text variant="heading" className="text-base">Tip your driver</Text>
        <View className="flex-row gap-2 mt-3">
          {[3, 5, 8].map((t) => (
            <Pressable key={t} onPress={() => setTip(t)} accessibilityRole="button" accessibilityLabel={`Tip ${t} dollars`} accessibilityState={{ selected: tip === t }} testID={`tip-${t}`} className={`flex-1 rounded-xl items-center justify-center ${tip === t ? "bg-primary" : "bg-surface-2 border border-line"}`} style={{ minHeight: 44, minWidth: 44 }}>
              <Text className={tip === t ? "text-on-primary font-bold" : "text-ink font-semibold"}>${t}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setTip(0)} accessibilityRole="button" accessibilityLabel="No tip" accessibilityState={{ selected: tip === 0 }} testID="tip-none" className={`flex-1 rounded-xl items-center justify-center ${tip === 0 ? "bg-primary-soft border border-primary" : "bg-surface-2 border border-line"}`} style={{ minHeight: 44, minWidth: 44 }}>
            <Text className="text-ink font-semibold">No tip</Text>
          </Pressable>
        </View>
      </Card>

      <Card className="mt-3">
        <Text variant="label" nativeID="rate-comments-label" className="mb-2">Additional comments, optional</Text>
        <TextInput
          value={comments}
          onChangeText={setComments}
          placeholder="Tell us more"
          placeholderTextColor={colors.ink3}
          accessibilityLabel="Additional comments, optional"
          accessibilityLabelledBy="rate-comments-label"
          testID="rate-comments"
          multiline
          style={{ color: colors.ink, fontSize: 17, minHeight: 80, textAlignVertical: "top", borderWidth: 1.5, borderColor: colors.ink3, borderRadius: 12, padding: 12 }}
        />
      </Card>

      {err ? (
        <View accessibilityRole="alert" className="flex-row items-center mt-3">
          <Ionicons name="alert-circle" size={16} color={colors.danger} />
          <Text variant="caption" className="text-danger ml-1 flex-1">{err}</Text>
        </View>
      ) : null}
      <Button
        title={busy ? "Processing…" : tip > 0 ? `Pay · Tip $${tip}` : "Submit rating"}
        className="mt-6"
        testID="rate-submit"
        accessibilityLabel={tip > 0 ? `Pay, tip ${tip} dollars` : "Submit rating"}
        disabled={busy || (driver === 0 && experience === 0)}
        loading={busy}
        onPress={submit}
      />
    </Screen>
  );
}
