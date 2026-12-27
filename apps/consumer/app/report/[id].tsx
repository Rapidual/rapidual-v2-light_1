import { useEffect, useState } from "react";
import { View, Pressable, TextInput } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { REPORT_ISSUE_LABEL, type ReportIssue } from "@rapidual/shared";
import { bagSubtotalCents, currency } from "@rapidual/utils";
import { Screen, Text, Card, Button, Stepper } from "@rapidual/ui";
import { useLocalSearchParams } from "expo-router";
import { useColors } from "@/theme/tokens";
import { pickCustodyPhoto, uploadReportPhoto } from "@/lib/photos";
import { fetchBagCountReport } from "@/data/bagCountReport";
import { fetchReceipt } from "@/data/receipt";
import { submitClaim } from "@/data/repo";
import { SupportCall } from "@/components/SupportCall";
import { CareCard, useOrderCare } from "@/components/care/CareCard";
import { useGoBack } from "@/hooks/useGoBack";
import { success, failure } from "@/lib/haptics";

const ISSUES = [
  { k: "bag_count", icon: "calculator" },
  { k: "missing", icon: "help-buoy" },
  { k: "damage", icon: "alert-circle" },
  { k: "redo", icon: "refresh" },
  { k: "late", icon: "time" },
  { k: "other", icon: "ellipsis-horizontal" },
] as const satisfies readonly { k: ReportIssue; icon: keyof typeof Ionicons.glyphMap }[];

export default function Report() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/activity");
  const { id, issue: opened } = useLocalSearchParams<{ id: string; issue?: string }>();
  const [issue, setIssue] = useState<ReportIssue | null>(null);
  const [details, setDetails] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Offered only for a laundry order WashHQ has counted, with a count that could be lower, once.
  const [count, setCount] = useState<{ counted: number; promoCode: string | null; paid: boolean } | null>(null);
  const [sent, setSent] = useState(1);
  useEffect(() => {
    let gone = false;
    void Promise.all([fetchReceipt(String(id)), fetchBagCountReport(String(id))]).then(([read, already]) => {
      if (gone || already !== null || read.status !== "ready" || !read.receipt.countedAt || read.receipt.bags < 2) return;
      const { bags, lines, state } = read.receipt;
      setCount({ counted: bags, promoCode: lines?.promoCode ?? null, paid: state === "paid" });
      setSent(bags - 1);
      if (opened === "bag_count") setIssue("bag_count");
    });
    return () => { gone = true; };
  }, [id, opened]);
  // Only the server prices a promo, so with one we don't guess the amount.
  const refund = count && !count.promoCode ? bagSubtotalCents(count.counted) - bagSubtotalCents(sent) : null;

  const care = useOrderCare(String(id));
  const offers = care ? { redo: care.canRewash || care.canRefund, damage: care.canClaimDamage } : { redo: false, damage: false };

  const submit = async () => {
    if (!issue || busy) return;
    setBusy(true);
    setError(null);
    try {
      let path: string | null = null;
      if (photo) {
        path = await uploadReportPhoto(String(id), photo);
        if (!path) {
          setError("Your photo didn't upload, so nothing was sent. Try again, or remove the photo.");
          return;
        }
      }
      if (await submitClaim(String(id), issue, details, path, issue === "bag_count" ? sent : undefined)) { success(); setDone(true); }
      else { failure(); setError("Your report wasn't sent. Check your connection and try again."); }
    } finally {
      setBusy(false);
    }
  };

  const attach = async () => {
    const uri = await pickCustodyPhoto();
    if (uri) setPhoto(uri);
  };

  if (done) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-20 h-20 rounded-full bg-success/15 items-center justify-center"><Ionicons name="checkmark-circle" size={56} color={colors.success} /></View>
          <Text variant="title" className="mt-4 text-center">Report sent</Text>
          <Text variant="label" className="mt-1 text-center">
            {issue === "bag_count" ? "We'll check the photos and scans, then tell you what we found." : `Your report on order #${String(id).slice(-4).toUpperCase()} went to our team.`}
          </Text>
          <Button title="Done" className="mt-6" onPress={goBack} />
          <SupportCall lead="Can't wait?" testID="report-sent-call" />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <View style={{ flexShrink: 1 }}>
          <Text variant="title">Report a problem</Text>
          <Text variant="caption">Order #{String(id).slice(-4).toUpperCase()}</Text>
        </View>
      </View>

      <CareCard orderId={String(id)} care={care} />

      <Text variant="label" className="mb-2">{offers.redo || offers.damage ? "Something else?" : "What went wrong?"}</Text>
      <View className="gap-2.5">
        {ISSUES.filter((o) => (o.k === "bag_count" ? count : o.k === "redo" ? !offers.redo : o.k === "damage" ? !offers.damage : true)).map((o) => (
          <Pressable key={o.k} onPress={() => setIssue(o.k)} accessibilityRole="radio" accessibilityState={{ selected: issue === o.k }} accessibilityLabel={REPORT_ISSUE_LABEL[o.k]} testID={`report-issue-${o.k}`}>
            <Card className={`flex-row items-center ${issue === o.k ? "border-primary" : ""}`}>
              <Ionicons name={o.icon} size={20} color={issue === o.k ? colors.orange : colors.inkMuted} />
              <Text variant="body" className="flex-1 ml-3 text-sm">{REPORT_ISSUE_LABEL[o.k]}</Text>
              {issue === o.k ? <Ionicons name="checkmark-circle" size={20} color={colors.orange} /> : null}
            </Card>
          </Pressable>
        ))}
      </View>

      {issue === "bag_count" && count ? (
        <Card className="mt-4" testID="report-count">
          <Text variant="label">WashHQ counted {count.counted}. How many did you send?</Text>
          <View className="my-4"><Stepper testID="report-bags" value={sent} min={1} max={count.counted - 1} onChange={setSent} label="How many bags did you send?" noun="bag" /></View>
          <Text variant="footnote" testID="report-refund">
            {count.paid ? `If that's right, ${refund === null ? "the difference" : currency(refund / 100)} goes back to your card.` : "If that's right, you'll be charged for the lower number."}
          </Text>
        </Card>
      ) : null}

      <Card className="mt-4">
        <Text variant="label" className="mb-2">Details (optional)</Text>
        <TextInput
          value={details}
          onChangeText={setDetails}
          placeholder="Tell us what happened…"
          placeholderTextColor={colors.inkFaint}
          multiline
          maxLength={2000}
          accessibilityLabel="Details, optional"
          testID="report-details"
          style={{ color: colors.ink, fontSize: 15, minHeight: 70, textAlignVertical: "top" }}
        />
      </Card>

      <Pressable onPress={() => void attach()} accessibilityRole="button" accessibilityLabel={photo ? "Photo added. Choose another" : "Add a photo"} style={{ minHeight: 48 }} className="flex-row items-center justify-center rounded-2xl bg-navy-700 border border-navy-600/60 py-3 mt-3 active:opacity-80">
        <Ionicons name={photo ? "checkmark-circle" : "camera"} size={18} color={photo ? colors.success : colors.orange} />
        <Text className="text-ink font-semibold ml-2">{photo ? "Photo added" : "Add a photo"}</Text>
      </Pressable>

      {photo ? (
        <Pressable onPress={() => setPhoto(null)} accessibilityRole="button" accessibilityLabel="Remove photo" style={{ minHeight: 44 }} className="items-center justify-center py-2">
          <Text variant="caption" className="underline">Remove photo</Text>
        </Pressable>
      ) : null}
      {error ? <Text variant="caption" className="mt-3 text-danger" accessibilityRole="alert" testID="report-error">{error}</Text> : null}
      <Button title={busy ? "Sending…" : "Send report"} className="mt-4" testID="report-submit" accessibilityLabel="Send report" disabled={!issue || busy} loading={busy} onPress={() => void submit()} />
      <SupportCall />
    </Screen>
  );
}
