import { useState } from "react";
import { Linking, Modal, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Input, Text } from "@rapidual/ui";
import { SUPPORT_EMAIL, SUPPORT_MAIL_URL, SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import { useGrowthFlag } from "./flag";
import { submitPostDeliveryReview } from "./api";
import { routePostDeliveryReview } from "../../../../../packages/growth/src/index.ts";

const TIPS = [0, 200, 400, 600];

export function PostDeliveryFeedbackModal({
  visible,
  orderId,
  onClose,
  onAppStorePrompt,
}: {
  visible: boolean;
  orderId: string;
  onClose: () => void;
  onAppStorePrompt?: () => void;
}) {
  const on = useGrowthFlag();
  const colors = useColors();
  const [stars, setStars] = useState(0);
  const [tipCents, setTipCents] = useState(0);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"app_store" | "support" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!on || !visible) return null;

  const preview = stars ? routePostDeliveryReview({ stars, issueReport: issue, tipCents }) : null;
  const unhappy = preview && "route" in preview && preview.route === "support";

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const result = await submitPostDeliveryReview({ orderId, stars, tipCents, issueReport: issue });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return;
    }
    if (result.promptAppStore) {
      setDone("app_store");
      onAppStorePrompt?.();
    } else {
      setDone("support");
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <Card className="rounded-t-3xl px-5 pb-8 pt-5" testID="post-delivery-feedback">
          <Text variant="title2" accessibilityRole="header">How did we do?</Text>
          <View className="flex-row gap-2 mt-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                onPress={() => setStars(n)}
                accessibilityRole="button"
                accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`}
                testID={`feedback-star-${n}`}
                style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name={n <= stars ? "star" : "star-outline"} size={32} color={n <= stars ? colors.primary : colors.ink3} />
              </Pressable>
            ))}
          </View>
          <Text variant="label" className="mt-4 mb-2">Add a tip</Text>
          <View className="flex-row gap-2">
            {TIPS.map((cents) => (
              <Pressable
                key={cents}
                onPress={() => setTipCents(cents)}
                accessibilityRole="button"
                accessibilityLabel={cents === 0 ? "No tip" : `Tip ${cents / 100} dollars`}
                className={`rounded-full px-3 py-3 ${tipCents === cents ? "bg-primary" : "bg-surface-2"}`}
                testID={`feedback-tip-${cents}`}
              >
                <Text variant="label" className={tipCents === cents ? "text-on-primary" : ""}>
                  {cents === 0 ? "No tip" : `$${cents / 100}`}
                </Text>
              </Pressable>
            ))}
          </View>
          <Input
            label="Anything we should fix?"
            value={issue}
            onChangeText={setIssue}
            placeholder="Optional. This goes to Thomas, not the App Store."
            testID="feedback-issue"
          />
          {unhappy ? (
            <Text variant="footnote" testID="feedback-private">
              We'll send this privately to Thomas at {SUPPORT_EMAIL} or {SUPPORT_PHONE}.
            </Text>
          ) : null}
          {problem ? <Text variant="footnote" className="mt-2">{problem}</Text> : null}
          {done === "app_store" ? (
            <Text variant="body" className="mt-3" testID="feedback-app-store">Thanks. If you have a moment, a rating on the App Store helps a neighbor find us.</Text>
          ) : null}
          {done === "support" ? (
            <View className="mt-3" testID="feedback-support">
              <Text variant="body">Thomas will look at this himself.</Text>
              <Button className="mt-2" variant="secondary" title="Email Thomas" onPress={() => { void Linking.openURL(SUPPORT_MAIL_URL); }} />
              <Button className="mt-2" variant="ghost" title={`Call ${SUPPORT_PHONE}`} onPress={() => { void Linking.openURL(SUPPORT_TEL_URL); }} />
            </View>
          ) : null}
          {!done ? (
            <Button className="mt-4" title="Send" loading={busy} disabled={stars < 1} onPress={() => { void submit(); }} testID="feedback-send" />
          ) : (
            <Button className="mt-4" title="Done" onPress={onClose} />
          )}
        </Card>
      </View>
    </Modal>
  );
}
