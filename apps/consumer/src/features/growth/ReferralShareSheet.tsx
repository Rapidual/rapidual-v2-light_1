import { useEffect, useState } from "react";
import { Platform, Share, View } from "react-native";
import { Button, Sheet, Text } from "@rapidual/ui";
import { REFERRAL_GET_CENTS, REFERRAL_GIVE_CENTS } from "../../../../../packages/growth/src/index.ts";
import { useGrowthFlag } from "./flag";
import { fetchReferralState, type ReferralState } from "./api";

const dollars = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

export function ReferralShareSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const on = useGrowthFlag();
  const [state, setState] = useState<ReferralState | null>(null);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!on || !visible) return;
    let current = true;
    void fetchReferralState().then((row) => {
      if (!current) return;
      setState(row);
      setProblem(row ? null : "Couldn't load your referral link.");
    });
    return () => { current = false; };
  }, [on, visible]);

  if (!on || !visible) return null;

  const share = async () => {
    if (!state) return;
    await Share.share({
      message: `Try Rapidual in Orange County. Use my code ${state.code} and we each get ${dollars(REFERRAL_GIVE_CENTS)} after your first order. ${state.url}`,
      url: state.url,
    }).catch(() => undefined);
  };

  const copy = async () => {
    if (!state) return;
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(state.url);
      } else {
        await Share.share({ message: state.url, url: state.url });
      }
      setCopied(true);
    } catch {
      setProblem("Couldn't copy the link.");
    }
  };

  return (
    <Sheet testID="referral-share" className="px-5 pb-8 pt-2">
      <Text variant="title2" accessibilityRole="header">Give {dollars(REFERRAL_GIVE_CENTS)}, get {dollars(REFERRAL_GET_CENTS)}</Text>
      <Text variant="body" className="mt-2">
        Share your link. Credit unlocks after your friend's first completed order.
      </Text>
      {problem ? <Text variant="footnote" className="mt-3">{problem}</Text> : null}
      {state ? (
        <View className="mt-4">
          <Text variant="eyebrow">Your code</Text>
          <Text variant="title1" className="mt-1" testID="referral-code">{state.code}</Text>
          <Text variant="footnote" className="mt-1" testID="referral-url">{state.url}</Text>
          <Text variant="body" className="mt-3" testID="referral-balance">
            Credit ready: ${(state.balanceCents / 100).toFixed(state.balanceCents % 100 === 0 ? 0 : 2)}
          </Text>
          <Button className="mt-4" title="Share link" onPress={() => { void share(); }} testID="referral-share-native" />
          <Button className="mt-2" variant="secondary" title={copied ? "Copied" : "Copy link"} onPress={() => { void copy(); }} testID="referral-copy" />
        </View>
      ) : null}
      <Button className="mt-3" variant="ghost" title="Close" onPress={onClose} />
    </Sheet>
  );
}
