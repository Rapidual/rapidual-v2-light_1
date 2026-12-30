import { useState } from "react";
import { View } from "react-native";
import { clockLabel } from "@rapidual/shared";
import { Button, Card, Text, useLargeText } from "@rapidual/ui";
import { failure, success } from "@/lib/haptics";
import { answerOffer, type Offer, type OrderLine } from "./data";
import { Photo, money } from "./parts";

function Side({ image, name, detail, price, label }: { image: string | null; name: string; detail: string | null; price: string; label: string }) {
  const large = useLargeText();
  return (
    <View style={{ flex: large ? undefined : 1 }} accessible accessibilityLabel={[label, name, detail, price].filter(Boolean).join(", ")}>
      <Text variant="label">{label}</Text>
      <View className="mt-2"><Photo url={image} size={large ? 160 : 132} /></View>
      <Text variant="body" className="mt-2">{name}</Text>
      {detail ? <Text variant="footnote">{detail}</Text> : null}
      <Text variant="headline" className="mt-0.5">{price}</Text>
    </View>
  );
}

/** Something's out, and this is what we found instead. One tap either way. No answer is a skip, and they never pay for what didn't come. */
export function SwapCard({ offer, line, onAnswered }: { offer: Offer; line: OrderLine; onAnswered: () => void }) {
  const large = useLargeText();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (yes: boolean) => {
    if (busy) return;
    setBusy(yes ? "yes" : "no");
    setError(null);
    const said = await answerOffer(offer.id, yes);
    if ("problem" in said) { failure(); setError(said.problem); setBusy(null); return; }
    if (said.status === "approved") success();
    onAnswered();
  };
  const more = offer.priceCents * offer.qty - line.priceCents * line.qty;
  return (
    <Card className="mt-4" elevated testID={`swap-${offer.id}`}>
      <Text variant="title2" accessibilityRole="header">{`${line.name} is out`}</Text>
      <Text variant="body" className="mt-1">{`Want this instead? Tell us by ${clockLabel(offer.answerBy)}, or we'll skip it.`}</Text>
      <View className={large ? "mt-4" : "flex-row mt-4"} style={{ gap: 16 }}>
        <Side label="You picked" image={line.image} name={line.name} detail={line.detail} price={`${line.qty} × ${money(line.priceCents)}`} />
        <Side label="We found" image={offer.image} name={offer.name} detail={offer.detail} price={`${offer.qty} × ${money(offer.priceCents)}`} />
      </View>
      <Text variant="footnote" className="mt-3">{more === 0 ? "The price is the same." : more > 0 ? `That's ${money(more)} more, plus tax.` : `That's ${money(-more)} less.`}</Text>
      {error ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert">{error}</Text> : null}
      <View className={large ? "mt-3" : "flex-row mt-3"} style={{ gap: 10 }}>
        <View className={large ? "" : "flex-1"}><Button title="Skip it" variant="secondary" loading={busy === "no"} disabled={busy === "yes"} onPress={() => void answer(false)} testID="swap-skip" /></View>
        <View className={large ? "" : "flex-1"}><Button title="Yes, swap it" loading={busy === "yes"} disabled={busy === "no"} onPress={() => void answer(true)} testID="swap-yes" /></View>
      </View>
    </Card>
  );
}
