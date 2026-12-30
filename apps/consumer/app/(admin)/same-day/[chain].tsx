import { useCallback, useState } from "react";
import { Linking, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { readRetailItems, type BranchHours, type RetailItemRow } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text } from "@rapidual/ui";
import { confirmBranch, fetchBranches, fetchChains, fetchItems, saveItems, setChain, setItem, type AdminBranch, type AdminChain, type AdminItem } from "@/admin/sameday/data";
import { matches, pickImages, takePhoto, uploadItemPhoto, uploadLogo } from "@/admin/sameday/images";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { showPhone } from "@/lib/driverApplication";
import { outcome } from "@/lib/haptics";
import { Done, Pills, Problem } from "@/partner/parts";
import { pickSpreadsheet } from "@/partner/pickFile";
import { Header, Logo, Photo, money } from "@/sameday/parts";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (t: string) => { const [h = 0, m = 0] = t.split(":").map(Number); return h === 23 && m === 59 ? "midnight" : `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };
/** "Mon to Sat 8 AM to 10 PM", days alike put together. */
export function hoursLines(hours: readonly BranchHours[]): string[] {
  const runs: { from: number; to: number; words: string }[] = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const h = hours.find((x) => x.weekday === d), words = h ? `${clock(h.opens)} to ${clock(h.closes)}` : "closed", last = runs.at(-1);
    if (last && last.words === words) last.to = d; else runs.push({ from: d, to: d, words });
  }
  return runs.map((r) => `${r.from === r.to ? DAY[r.from] : `${DAY[r.from]} to ${DAY[r.to]}`} ${r.words}`);
}
const SHOWN = 40;

/** Ops: one retailer. Its logo, its branches, its items and their photos, and whether it's on sale. */
export default function Retailer() {
  const { chain: id = "" } = useLocalSearchParams<{ chain: string }>();
  const goBack = useGoBack("/(admin)/same-day/stores");
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; chain: AdminChain; items: AdminItem[]; branches: AdminBranch[] }>({ status: "loading" });
  const [tab, setTab] = useState("items");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [find, setFind] = useState("");
  // What the last file called each photo, so photos picked next find their items.
  const [named, setNamed] = useState<Record<string, string | null>>({});
  const load = useCallback(async () => {
    const [chains, items, branches] = await Promise.all([fetchChains(), fetchItems(id), fetchBranches(id)]);
    const chain = chains?.find((c) => c.id === id);
    setState((was) => (chain && items && branches ? { status: "ready", chain, items, branches } : was.status === "ready" ? was : { status: "error" }));
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status !== "ready") return <Screen><Header onBack={goBack} /><LoadState status={state.status} what="this retailer" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="retailer" /></Screen>;
  const { chain, items, branches } = state;

  const act = async (key: string, what: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(key); setError(null); setSaid(null);
    setError(outcome(await what()));
    await load();
    setBusy(null);
  };
  const logo = () => act("logo", async () => {
    const f = (await pickImages(false))?.[0];
    if (!f) return null;
    const up = await uploadLogo(chain.id, f.uri);
    return "problem" in up ? up.problem : setChain(chain.id, chain.status, up.path);
  });
  const photo = async (item: AdminItem, uri: string, sell: boolean): Promise<string | null> => {
    const up = await uploadItemPhoto(chain.id, uri);
    return "problem" in up ? up.problem : setItem(item.id, sell && item.status === "draft" ? "live" : item.status, up.path);
  };
  const file = () => act("file", async () => {
    const picked = await pickSpreadsheet();
    if (!picked.ok) return picked.message;
    const read = readRetailItems(picked.text);
    if (read.problems.length > 0) return read.problems.slice(0, 3).map((p) => `Line ${p.line}: ${p.message}`).join(" ") + (read.problems.length > 3 ? ` And ${read.problems.length - 3} more.` : "") + " Nothing was saved.";
    const problem = await saveItems(chain.id, read.rows);
    if (problem) return problem;
    setNamed(Object.fromEntries(read.rows.map((r) => [r.sku, r.image])));
    const linked = await photosFromLinks(read.rows);
    setSaid([`${read.rows.length} ${read.rows.length === 1 ? "item" : "items"} saved`, linked > 0 ? `${linked} photos added` : null, read.tooMuch > 0 ? `${read.tooMuch} left out for costing too much` : null].filter(Boolean).join(", "));
    return null;
  });
  /** A feed's own photo links, copied into our storage. One that won't open is left for a person. */
  const photosFromLinks = async (rows: readonly RetailItemRow[]): Promise<number> => {
    const now = await fetchItems(chain.id);
    let added = 0;
    for (const r of rows) {
      const item = now?.find((i) => i.sku === r.sku);
      if (!item || item.image || !r.image?.startsWith("https://")) continue;
      if ((await photo(item, r.image, false)) === null) added += 1;
    }
    return added;
  };
  const photos = () => act("photos", async () => {
    const files = await pickImages(true);
    if (!files) return null;
    let added = 0;
    const lost: string[] = [];
    for (const f of files) {
      const item = items.find((i) => matches(f.name, i.sku, named[i.sku] ?? null));
      if (!item || (await photo(item, f.uri, false)) !== null) lost.push(f.name); else added += 1;
    }
    if (added > 0) setSaid(`${added} ${added === 1 ? "photo" : "photos"} added`);
    return lost.length > 0 ? `${lost.slice(0, 5).join(", ")} didn't match an item. Name each photo after its SKU.` : null;
  });
  const sellAll = () => act("all", async () => {
    for (const i of items) if (i.status === "draft" && i.image) { const problem = await setItem(i.id, "live"); if (problem) return problem; }
    return null;
  });
  const words = find.trim().toLowerCase(), shown = items.filter((i) => !words || `${i.name} ${i.sku}`.toLowerCase().includes(words)), ready = items.filter((i) => i.status === "draft" && i.image).length, bare = items.filter((i) => !i.image).length;

  return (
    <Screen scroll onRefresh={load}>
      <Header title={chain.name} onBack={goBack} />
      <Card testID="retailer-screen">
        <Logo name={chain.name} url={chain.logo} width="100%" height={96} />
        <Button title={chain.logo ? "Change the logo" : "Add the logo"} variant="secondary" size="md" className="mt-3" loading={busy === "logo"} onPress={() => void logo()} testID="retailer-logo-add" />
        {chain.status === "live" ? <Button title="Pause this retailer" variant="ghost" size="md" className="mt-2" loading={busy === "chain"} onPress={() => void act("chain", () => setChain(chain.id, "paused"))} testID="retailer-pause" />
          : <Button title="Put it on sale" className="mt-2" loading={busy === "chain"} onPress={() => void act("chain", () => setChain(chain.id, "live"))} testID="retailer-live" />}
      </Card>
      <View className="mt-3">{said ? <Done>{said}</Done> : null}<Problem message={error} testID="retailer-error" /></View>
      <Pills label="Show" testID="retailer-tab" className="mb-4" options={[{ key: "items", label: `Items ${items.length}` }, { key: "branches", label: `Branches ${branches.length}` }]} selected={tab} onSelect={setTab} />
      {tab === "items" ? (
        <>
          <Button title="Add items from a file" size="md" loading={busy === "file"} onPress={() => void file()} testID="items-file" />
          {bare > 0 ? <Button title={`Add photos. ${bare} ${bare === 1 ? "needs" : "need"} one`} size="md" variant="secondary" className="mt-2" loading={busy === "photos"} onPress={() => void photos()} testID="items-photos" /> : null}
          {ready > 0 ? <Button title={`Put ${ready} on sale`} size="md" variant="secondary" className="mt-2" loading={busy === "all"} onPress={() => void sellAll()} testID="items-live" /> : null}
          {items.length > 8 ? <Input className="mt-4" label="Find an item" value={find} onChangeText={setFind} autoCorrect={false} testID="items-find" /> : null}
          {items.length === 0 ? <EmptyState testID="items-none" title="No items yet" body="The file needs sku, name, price, and url. An affiliate product feed works as it is." action={{ label: "Add items from a file", onPress: () => void file() }} /> : null}
          {shown.slice(0, SHOWN).map((i) => (
            <Card key={i.id} className="mt-3" testID={`item-${i.sku}`}>
              <View className="flex-row items-center" style={{ gap: 12 }}>
                <Photo url={i.image} size={56} radius={12} />
                <View className="flex-1"><Text variant="body">{i.name}</Text><Text variant="footnote">{[money(i.priceCents), i.detail, i.image ? (i.status === "live" ? "On sale" : "Not on sale") : "Needs a photo"].filter(Boolean).join(" · ")}</Text></View>
              </View>
              <View className="flex-row flex-wrap mt-2" style={{ gap: 8 }}>
                <Button title={i.image ? "New photo" : "Take a photo"} size="md" variant="secondary" loading={busy === `cam-${i.id}`} onPress={() => void act(`cam-${i.id}`, async () => { const p = await takePhoto(); return !p ? null : "problem" in p ? p.problem : photo(i, p.uri, true); })} testID={`item-camera-${i.sku}`} />
                {i.image ? <Button title={i.status === "live" ? "Take off sale" : "Put on sale"} size="md" variant="ghost" loading={busy === `sell-${i.id}`} onPress={() => void act(`sell-${i.id}`, () => setItem(i.id, i.status === "live" ? "hidden" : "live"))} testID={`item-sell-${i.sku}`} /> : null}
              </View>
            </Card>
          ))}
          {shown.length > SHOWN ? <Text variant="footnote" className="mt-3">{`Showing ${SHOWN} of ${shown.length}. Search to find another.`}</Text> : null}
        </>
      ) : branches.length === 0 ? <EmptyState testID="branches-none" title="No branches yet" body="Add them from a file on the Retailers page." action={{ label: "Go back", onPress: goBack }} /> : branches.map((b) => (
        <Card key={b.id} className="mb-3" testID={`branch-${b.id}`}>
          <Text variant="headline">{b.line1}</Text>
          <Text variant="body">{`${b.city}, CA ${b.zip}`}</Text>
          {b.phone ? <Text variant="body">{showPhone(b.phone)}</Text> : null}
          {hoursLines(b.hours).map((h) => <Text key={h} variant="footnote">{h}</Text>)}
          <Text variant="footnote" className="mt-1">{b.live ? "Drivers can be sent here" : b.confirmed ? "Paused" : "Check the address and hours with the store first"}</Text>
          <View className="flex-row flex-wrap mt-2" style={{ gap: 8 }}>
            {b.source ? <Button title="Open its store page" size="md" variant="secondary" onPress={() => { Linking.openURL(b.source!).catch(() => undefined); }} testID={`branch-page-${b.id}`} /> : null}
            <Button title={b.live ? "Stop using it" : "It's right. Use it"} size="md" variant={b.live ? "ghost" : "primary"} loading={busy === `b-${b.id}`} onPress={() => void act(`b-${b.id}`, () => confirmBranch(b.id, !b.live))} testID={`branch-confirm-${b.id}`} />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
