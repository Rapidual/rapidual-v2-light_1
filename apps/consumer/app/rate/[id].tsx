import { useEffect, useRef, useState } from "react";
import { View, Pressable, TextInput, AccessibilityInfo } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card, Button, Input, useLargeText } from "@rapidual/ui";
import { TIP_MAX_CENTS, tipFailureCopy, type TipClientCode } from "@rapidual/utils";
import { useLocalSearchParams } from "expo-router";
import { Stars } from "@/components/Stars";
import { useColors } from "@/theme/tokens";
import { useActivity } from "@/store/activity";
import { submitRating } from "@/data/repo";
import { presentTipPayment } from "@/lib/payments";
import { useGoBack } from "@/hooks/useGoBack";
import { success } from "@/lib/haptics";

/** The server's limit, in dollars. */
const TIP_MOST = TIP_MAX_CENTS / 100;

export default function RateOrder() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/activity");
  const large = useLargeText();
  const { id, stars } = useLocalSearchParams<{ id: string; stars?: string }>();
  const markRated = useActivity((s) => s.markRated);
  const [driver, setDriver] = useState(0);
  // Tapped on the order. It opens here with those stars filled in.
  const [experience, setExperience] = useState(/^[1-5]$/.test(stars ?? "") ? Number(stars) : 0);
  const [comments, setComments] = useState("");
  const [tip, setTip] = useState(0);
  const [other, setOther] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errCode, setErrCode] = useState<TipClientCode | null>(null);
  const inflight = useRef(false);

  useEffect(() => {
    if (err) AccessibilityInfo.announceForAccessibility(err);
  }, [err]);

  const submit = async () => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setErr(null);
    setErrCode(null);
    try {
      let tipCents = 0;
      if (tip > 0) {
        const pay = await presentTipPayment(String(id), tip * 100);
        if (!pay.ok) {
          const code = pay.code ?? "network";
          setErrCode(code);
          setErr(pay.message || tipFailureCopy(code).message);
          return;
        }
        tipCents = pay.amountCents ?? tip * 100;
      }
      const saved = await submitRating(String(id), {
        driver,
        timeliness: experience || driver,
        quality: experience || driver,
        tipCents,
        comments,
      });
      if (!saved) {
        setErrCode("network");
        setErr(tip > 0
          ? "Your tip was sent, but the rating did not save. Try again — you will not be charged twice."
          : "The rating did not save. Try again.");
        return;
      }
      markRated(String(id));
      success();
      setDone(true);
      setTimeout(goBack, 1100);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Screen>
        <View testID="rating-success" className="flex-1 items-center justify-center">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center">
            <Ionicons name="checkmark-circle" size={56} color={colors.success} />
          </View>
          <Text variant="title" className="mt-4">Thanks for the rating!</Text>
        </View>
      </Screen>
    );
  }

  // One to a line at the largest text sizes, where five across would overlap.
  const tipSize = { minHeight: 44, minWidth: 44, flexGrow: 1, flexBasis: large ? ("100%" as const) : 0 };
  const failure = errCode ? tipFailureCopy(errCode) : null;

  return (
    <Screen scroll>
      <View testID="rating-screen" className="flex-row items-center justify-between pt-2 mb-4">
        <Text variant="title">Rate Your Experience</Text>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Close" testID="rating-close" hitSlop={12}><Ionicons name="close" size={26} color={colors.ink2} /></Pressable>
      </View>
      {id ? <Text variant="caption" className="-mt-2 mb-4">Order #{String(id).slice(-4).toUpperCase()}</Text> : null}

      <Card>
        <Text variant="heading" className="text-base">How was your driver's service?</Text>
        <Stars value={driver} onChange={setDriver} testID="rating-driver-star" />
      </Card>

      <Card className="mt-3">
        <Text variant="heading" className="text-base">How was your experience with Rapidual?</Text>
        <Stars value={experience} onChange={setExperience} testID="rating-experience-star" />
      </Card>

      <Card className="mt-3">
        <Text variant="heading" className="text-base">Tip your driver</Text>
        <Text variant="caption" className="mt-1">100% goes to your driver. Charged to your saved card.</Text>
        <View className="flex-row flex-wrap gap-2 mt-3">
          {[3, 5, 8].map((t) => (
            <Pressable key={t} onPress={() => { setTip(t); setOther(null); }} accessibilityRole="button" accessibilityLabel={`Tip ${t} dollars`} accessibilityState={{ selected: tip === t && other === null }} testID={`tip-option-${t}`} className={`rounded-xl py-2 items-center justify-center ${tip === t && other === null ? "bg-primary" : "bg-surface-2 border border-line"}`} style={tipSize}>
              <Text className={tip === t && other === null ? "text-on-primary font-bold" : "text-ink font-semibold"}>${t}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { setTip(0); setOther(""); }} accessibilityRole="button" accessibilityLabel="Another amount" accessibilityState={{ selected: other !== null }} testID="tip-option-other" className={`rounded-xl py-2 items-center justify-center ${other !== null ? "bg-primary" : "bg-surface-2 border border-line"}`} style={tipSize}>
            <Text className={other !== null ? "text-on-primary font-bold" : "text-ink font-semibold"}>Other</Text>
          </Pressable>
          <Pressable onPress={() => { setTip(0); setOther(null); }} accessibilityRole="button" accessibilityLabel="No tip" accessibilityState={{ selected: tip === 0 && other === null }} testID="tip-option-none" className={`rounded-xl py-2 items-center justify-center ${tip === 0 && other === null ? "bg-primary-soft border border-primary" : "bg-surface-2 border border-line"}`} style={tipSize}>
            <Text className="text-ink font-semibold">No tip</Text>
          </Pressable>
        </View>
        {other !== null ? (
          <View className="mt-3">
            <Input
              label={`Whole dollars, up to $${TIP_MOST}`} value={other} keyboardType="number-pad" maxLength={3} placeholder="0" testID="tip-other"
              onChangeText={(v) => { const digits = v.replace(/\D/g, ""); const dollars = Number(digits); setOther(digits); setTip(dollars >= 1 && dollars <= TIP_MOST ? dollars : 0); }}
            />
            {Number(other) > TIP_MOST ? <Text variant="footnote" className="mt-2 text-danger" accessibilityRole="alert">{`The most you can tip is $${TIP_MOST}.`}</Text> : null}
          </View>
        ) : null}
      </Card>

      <Card className="mt-3">
        <Text variant="label" nativeID="rate-comments-label" className="mb-2">Additional comments, optional</Text>
        <TextInput
          testID="rating-comments"
          value={comments}
          onChangeText={setComments}
          placeholder="Tell us more"
          placeholderTextColor={colors.ink3}
          accessibilityLabel="Additional comments, optional"
          accessibilityLabelledBy="rate-comments-label"
          multiline
          style={{ color: colors.ink, fontSize: 17, minHeight: 80, textAlignVertical: "top", borderWidth: 1.5, borderColor: colors.ink3, borderRadius: 12, padding: 12 }}
        />
      </Card>

      {err && failure ? (
        <View testID={`tip-result-${errCode}`} accessibilityRole="alert" className="mt-3">
          <Card>
            <Text variant="heading" className="text-base">{failure.title}</Text>
            <Text variant="caption" className="mt-1">{err}</Text>
          </Card>
        </View>
      ) : null}
      <Button
        testID="rating-submit"
        title={busy ? "Processing…" : tip > 0 ? `Pay · Tip $${tip}` : "Submit rating"}
        className="mt-6"
        accessibilityLabel={tip > 0 ? `Pay, tip ${tip} dollars` : "Submit rating"}
        disabled={busy || (driver === 0 && experience === 0) || (other !== null && other !== "" && tip === 0)}
        loading={busy}
        onPress={submit}
      />
    </Screen>
  );
}
