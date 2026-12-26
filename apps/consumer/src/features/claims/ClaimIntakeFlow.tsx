import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import { Button, Card, Input, Text } from "@rapidual/ui";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { useGrowthFlag } from "../growth/flag";
import { pickClaimPhoto, submitClaim, uploadClaimPhoto, type ClaimPhoto } from "./api";
import { CARE_WINDOW_HOURS, LOST_DAMAGED_CAP_CENTS, type ClaimType } from "../../../../../packages/growth/src/index.ts";

const CHOICES: { type: ClaimType; title: string; detail: string }[] = [
  { type: "rewash", title: "Wash it again, free", detail: `Within ${CARE_WINDOW_HOURS} hours of delivery` },
  { type: "refund", title: "Refund the order", detail: `Within ${CARE_WINDOW_HOURS} hours of delivery` },
  { type: "lost_damaged", title: "Lost or damaged item", detail: `Covered up to $${LOST_DAMAGED_CAP_CENTS / 100} an order` },
];

export function ClaimIntakeFlow({ orderId, onDone }: { orderId: string; onDone?: () => void }) {
  const on = useGrowthFlag();
  const [type, setType] = useState<ClaimType | null>(null);
  const [details, setDetails] = useState("");
  const [amount, setAmount] = useState("");
  const [photos, setPhotos] = useState<ClaimPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!on) return null;

  const addPhoto = async () => {
    const picked = await pickClaimPhoto();
    if (!picked) return;
    const uploaded = await uploadClaimPhoto(orderId, picked);
    if (!uploaded) {
      setProblem("Couldn't save that photo. Try again.");
      return;
    }
    setPhotos((rows) => [...rows, uploaded].slice(0, 6));
  };

  const send = async () => {
    if (!type) return;
    setBusy(true);
    setProblem(null);
    const dollars = Number(amount);
    const result = await submitClaim({
      orderId,
      type,
      details,
      amountCents: type === "lost_damaged" ? Math.round(dollars * 100) : undefined,
      photos: photos.map(({ path, contentType, byteLength, capturedAt }) => ({ path, contentType, byteLength, capturedAt })),
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return;
    }
    setDone(result.status);
    onDone?.();
  };

  return (
    <Card elevated testID="claim-intake">
      <Text variant="eyebrow">We'll make it right</Text>
      <Text variant="title2" accessibilityRole="header" className="mt-1">The Rapidual guarantee</Text>
      <Text variant="body" className="mt-2">
        Free rewash or a full refund within {CARE_WINDOW_HOURS} hours. Lost or damaged items are covered up to ${LOST_DAMAGED_CAP_CENTS / 100} an order. Thomas reviews every claim.
      </Text>
      {!type ? (
        <View className="mt-4 gap-2">
          {CHOICES.map((choice) => (
            <Pressable
              key={choice.type}
              onPress={() => setType(choice.type)}
              accessibilityRole="button"
              accessibilityLabel={choice.title}
              className="rounded-2xl border border-line px-4 py-3"
              testID={`claim-type-${choice.type}`}
            >
              <Text variant="headline">{choice.title}</Text>
              <Text variant="footnote">{choice.detail}</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <View className="mt-4">
          <Text variant="headline">{CHOICES.find((c) => c.type === type)?.title}</Text>
          <Input
            label="What happened?"
            value={details}
            onChangeText={setDetails}
            placeholder="A sentence or two is enough."
            testID="claim-details"
          />
          {type === "lost_damaged" ? (
            <Input
              label="Amount you're asking for"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              placeholder="Up to 100"
              testID="claim-amount"
            />
          ) : null}
          <Text variant="label" className="mb-2">Photos</Text>
          <View className="flex-row flex-wrap gap-2">
            {photos.map((photo) => (
              <Image key={photo.path} source={{ uri: photo.uri }} style={{ width: 72, height: 72, borderRadius: 12 }} />
            ))}
            {photos.length < 6 ? (
              <Pressable onPress={() => { void addPhoto(); }} accessibilityRole="button" accessibilityLabel="Add a photo" className="rounded-xl bg-surface-2 items-center justify-center" style={{ width: 72, height: 72 }} testID="claim-add-photo">
                <Text variant="caption">Add</Text>
              </Pressable>
            ) : null}
          </View>
          {problem ? <Text variant="footnote" className="mt-3" testID="claim-problem">{problem}</Text> : null}
          {done ? (
            <Text variant="body" className="mt-3" testID="claim-done">
              Thomas has this. Status: {done.replace("_", " ")}. Call {SUPPORT_PHONE} if you need him sooner.
            </Text>
          ) : (
            <Button className="mt-4" title="Send to Thomas" loading={busy} disabled={details.trim().length < 2} onPress={() => { void send(); }} testID="claim-send" />
          )}
          <Button className="mt-2" variant="ghost" title="Back" onPress={() => { setType(null); setProblem(null); }} />
        </View>
      )}
    </Card>
  );
}
