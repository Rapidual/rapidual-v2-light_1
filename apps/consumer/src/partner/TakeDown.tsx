import { useState } from "react";
import { View } from "react-native";
import { Button, Card, Input, Text } from "@rapidual/ui";
import { useRoles } from "@/store/roles";
import { blockProduct } from "./admin";
import { Problem } from "./parts";
import { outcome } from "@/lib/haptics";

/** For admins, on the page shoppers see. Everyone else gets nothing here. */
export function TakeDown({ productId, storeName }: { productId: string; storeName: string }) {
  const admin = useRoles((s) => s.roles.admin);
  const [step, setStep] = useState<"idle" | "asking" | "down">("idle");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!admin) return null;
  const why = reason.trim();
  const send = async (to: string | null) => {
    setBusy(true);
    const problem = outcome(await blockProduct(productId, to));
    setBusy(false);
    setError(problem);
    if (!problem) setStep(to ? "down" : "idle");
  };
  if (step === "idle") return <Button title="Take this down" variant="ghost" className="mt-6" onPress={() => setStep("asking")} testID="takedown" />;
  return (
    <Card className="mt-6" testID="takedown-card">
      {step === "down" ? (
        <>
          <Text variant="headline">It's down</Text>
          <Text variant="body" className="mt-1 mb-3">{`Shoppers can't see it. ${storeName} can see why.`}</Text>
          <Problem message={error} testID="takedown-error" />
          <Button title="Put it back" variant="secondary" loading={busy} onPress={() => void send(null)} testID="takedown-undo" />
        </>
      ) : (
        <>
          <Input label={`Why? ${storeName} sees this.`} value={reason} onChangeText={setReason} maxLength={200} error={tried && why.length < 5 ? "Say why in a few words" : undefined} testID="takedown-reason" />
          <Problem message={error} testID="takedown-error" />
          <Button title="Take it down" variant="destructive" loading={busy} onPress={() => { setTried(true); if (why.length >= 5) void send(why); }} testID="takedown-send" />
          <Button title="Never mind" variant="ghost" className="mt-2" disabled={busy} onPress={() => { setStep("idle"); setTried(false); setError(null); }} testID="takedown-cancel" />
        </>
      )}
    </Card>
  );
}
