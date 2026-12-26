import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Button, Card, Input, Text, useLargeText } from "@rapidual/ui";
import { failure, success } from "@/lib/haptics";
import { supabase } from "@/lib/supabase";
import { useShopPlus } from "./plus";

async function fetchNote(orderId: string): Promise<string | null | undefined> {
  try {
    const { data, error } = await supabase.from("shop_gift_notes").select("note").eq("order_id", orderId).maybeSingle();
    return error ? undefined : ((data as { note?: string } | null)?.note ?? null);
  } catch {
    return undefined;
  }
}
/** Null when it saved, or what to say. */
export async function saveNote(orderId: string, note: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("set_gift_note", { p_order: orderId, p_note: note });
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
}

/** A few words the store writes on a card. They can change it until the store packs. */
export function GiftNote({ orderId, open }: { orderId: string; open: boolean }) {
  const on = useShopPlus();
  const large = useLargeText();
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => { void fetchNote(orderId).then(setSaved); }, [orderId]);
  useEffect(() => { if (on) load(); }, [on, load]);
  if (!on || saved === undefined || (!open && !saved)) return null;
  const save = async () => {
    setBusy(true);
    const failed = await saveNote(orderId, draft ?? "");
    setBusy(false);
    setProblem(failed);
    if (failed) { failure(); return; }
    success();
    setSaved((draft ?? "").trim() || null);
    setDraft(null);
  };
  return (
    <Card className="mt-4" testID="gift-note">
      <View className={large ? "" : "flex-row items-center"}>
        <Text variant="headline" className={large ? "" : "flex-1"}>{saved ? "Your gift note" : "Is it a gift?"}</Text>
        {/* Up here, because the keyboard covers whatever is under the note. */}
        {draft === null ? null : (
          <View className={large ? "mt-2" : "flex-row"}>
            <Button title="Cancel" variant="ghost" size="md" disabled={busy} onPress={() => { setDraft(null); setProblem(null); }} testID="gift-cancel" />
            <Button title={draft.trim() || !saved ? "Save" : "Remove"} accessibilityLabel={draft.trim() || !saved ? "Save note" : "Remove note"} size="md" loading={busy} disabled={!draft.trim() && !saved} onPress={() => void save()} testID="gift-save" />
          </View>
        )}
      </View>
      {draft === null ? (
        <>
          <Text variant="body" className="mt-1">{saved ?? "Add a note, and the store writes it on a card."}</Text>
          {open ? <Button title={saved ? "Change it" : "Add a note"} size="md" variant="secondary" className="mt-3" onPress={() => setDraft(saved ?? "")} testID="gift-edit" /> : null}
        </>
      ) : (
        <Input className="mt-3" label="Your note" value={draft} onChangeText={setDraft} multiline maxLength={300} autoFocus testID="gift-text" error={problem ?? undefined} />
      )}
    </Card>
  );
}
