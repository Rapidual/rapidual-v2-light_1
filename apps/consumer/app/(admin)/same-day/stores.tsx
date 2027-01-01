import { Fragment, useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { readBranches } from "@rapidual/shared";
import { Button, Card, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { fetchChains, saveBranch, notePlaces, setChain, type AdminChain } from "@/admin/sameday/data";
import { chainOf, pickImages, uploadLogo } from "@/admin/sameday/images";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { forwardGeocode } from "@/lib/mapboxGeocode";
import { Done, Problem } from "@/partner/parts";
import { pickSpreadsheet } from "@/partner/pickFile";
import { Header, Logo } from "@/sameday/parts";

const STATUS = { live: "On sale", draft: "Not on sale yet", paused: "Paused" } as const;

/** Ops: every retailer, what it still needs, and its logo. */
export default function SameDayStores() {
  const router = useRouter();
  const goBack = useGoBack("/(admin)/same-day");
  const { colors } = useTheme();
  const large = useLargeText();
  const [chains, setChains] = useState<AdminChain[] | null | undefined>(undefined);
  const [busy, setBusy] = useState<"logos" | "branches" | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const load = useCallback(async () => { const found = await fetchChains(); setChains((was) => found ?? was ?? null); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const logos = async () => {
    const files = await pickImages(true);
    if (!files || !chains) return;
    setBusy("logos"); setSaid(null); setProblems([]);
    const wrong: string[] = [];
    let added = 0;
    for (const f of files) {
      const id = chainOf(f.name, chains), chain = chains.find((c) => c.id === id);
      if (!chain) { wrong.push(`${f.name} isn't named after a retailer. Open the retailer and add it there.`); continue; }
      const up = await uploadLogo(chain.id, f.uri);
      const problem = "problem" in up ? up.problem : await setChain(chain.id, chain.status, up.path);
      if (problem) wrong.push(`${f.name}: ${problem}`); else added += 1;
    }
    setSaid(added > 0 ? `${added} ${added === 1 ? "logo" : "logos"} added` : null);
    setProblems(wrong);
    await load();
    setBusy(null);
  };
  const branches = async () => {
    const file = await pickSpreadsheet();
    if (!file.ok) { if (file.message) setProblems([file.message]); return; }
    if (!chains) return;
    setBusy("branches"); setSaid(null); setProblems([]);
    const read = readBranches(file.text, chains.map((c) => c.id));
    const wrong = read.problems.map((p) => `Line ${p.line}: ${p.message}`);
    let added = 0;
    const places: Parameters<typeof notePlaces>[0][number][] = [];
    // One bad line doesn't hold up the rest. It's listed, to fix and add again.
    for (const b of read.rows) {
      let at = b.lat !== null && b.lng !== null ? { lat: b.lat, lng: b.lng } : null;
      if (!at) {
        const found = await forwardGeocode(`${b.line1}, ${b.city}, CA ${b.zip}`, new AbortController().signal);
        if (found.ok) at = { lat: found.lat, lng: found.lng };
      }
      if (!at) { wrong.push(`${b.line1}, ${b.city} isn't on the map. Add its lat and lng to the file.`); continue; }
      const problem = await saveBranch(b, at);
      if (problem) wrong.push(`${b.line1}: ${problem}`); else { added += 1; const placed = b.lat === null ? "search" : (["both", "map", "address", "store"] as const).find((p) => p === b.placed); if (placed) places.push({ chain: b.chain, line1: b.line1, zip: b.zip, placed }); }
    }
    if (places.length > 0) await notePlaces(places);
    setSaid(added > 0 ? `${added} ${added === 1 ? "branch" : "branches"} loaded. Check each one before a driver goes there.` : null);
    setProblems(wrong);
    await load();
    setBusy(null);
  };
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Retailers" onBack={goBack} />
      {!chains ? <LoadState status={chains === null ? "error" : "loading"} what="the retailers" onRetry={() => { setChains(undefined); void load(); }} testID="retailers" /> : (
        <View testID="retailers-screen">
          <Button title="Add logos" onPress={() => void logos()} loading={busy === "logos"} disabled={busy === "branches"} testID="add-logos" />
          <Text variant="footnote" className="mt-2 mb-3">Name each file after its retailer, like target.png. Pick them all at once.</Text>
          <Button title="Add branches from a file" variant="secondary" onPress={() => void branches()} loading={busy === "branches"} disabled={busy === "logos"} testID="add-branches" />
          <Button title="Check the branches" variant="secondary" className="mt-2" onPress={() => router.push("/same-day/branches")} testID="check-branches" />
          <View className="mt-3">{said ? <Done>{said}</Done> : null}{problems.slice(0, 8).map((p) => <Problem key={p} message={p} testID="retailers-problem" />)}{problems.length > 8 ? <Text variant="footnote">{`And ${problems.length - 8} more.`}</Text> : null}</View>
          {[...chains.filter((c) => c.launch), ...chains.filter((c) => !c.launch)].map((c, i, all) => (
            <Fragment key={c.id}>
            {!c.launch && (i === 0 || all[i - 1]!.launch) ? <View className="mt-6" testID="retailers-later"><Text variant="title2" accessibilityRole="header">Later</Text><Text variant="footnote" className="mt-1">Loaded and off. They can&apos;t go on sale until you add them to the launch.</Text></View> : null}
            <Pressable onPress={() => router.push(`/same-day/${c.id}`)} accessibilityRole="button" accessibilityLabel={`${c.name}, ${STATUS[c.status]}`} testID={`retailer-${c.id}`} className="active:opacity-80">
              <Card className={large ? "mt-3" : "mt-3 flex-row items-center"}>
                <Logo name={c.name} url={c.logo} width={92} height={56} />
                <View className={large ? "mt-2" : "flex-1 ml-3"}>
                  {c.logo ? <Text variant="headline">{c.name}</Text> : null}
                  <Text variant={c.logo ? "footnote" : "headline"}>{STATUS[c.status]}</Text>
                  <Text variant="footnote" className="mt-0.5">{[c.logo ? null : "No logo", `${c.itemsLive} of ${c.items} items`, `${c.branchesLive} of ${c.branches} branches`].filter(Boolean).join(" · ")}</Text>
                </View>
                {large ? null : <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
              </Card>
            </Pressable>
            </Fragment>
          ))}
        </View>
      )}
    </Screen>
  );
}
