import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Button, Card, EmptyState, Input, Screen, Text } from "@rapidual/ui";
import { BranchCard } from "@/admin/sameday/BranchCard";
import { fetchBranches, fetchChains, fetchItems, setChain, setItem, setLaunch, type AdminBranch, type AdminChain, type AdminItem } from "@/admin/sameday/data";
import { matches, pickImages, takePhoto, uploadItemPhoto, uploadLogo } from "@/admin/sameday/images";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Done, Pills, Problem } from "@/partner/parts";
import { Header, Logo, Photo, money } from "@/sameday/parts";

const SHOWN = 40;

/** Ops: one retailer. Its logo, its branches, its items and their photos, and whether it's on sale. */
export default function Retailer() {
  const { chain: id = "" } = useLocalSearchParams<{ chain: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(admin)/same-day/stores");
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; chain: AdminChain; items: AdminItem[]; branches: AdminBranch[] }>({ status: "loading" });
  const [tab, setTab] = useState("items");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [find, setFind] = useState("");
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
  const photos = () => act("photos", async () => {
    const files = await pickImages(true);
    if (!files) return null;
    let added = 0;
    const lost: string[] = [];
    for (const f of files) {
      const item = items.find((i) => matches(f.name, i.sku));
      if (!item || (await photo(item, f.uri, false)) !== null) lost.push(f.name); else added += 1;
    }
    if (added > 0) setSaid(`${added} ${added === 1 ? "photo" : "photos"} added`);
    return lost.length > 0 ? `${lost.slice(0, 5).join(", ")} didn't match an item. Name each photo after its SKU.` : null;
  });
  const sellAll = () => act("all", async () => {
    for (const i of items) if (i.status === "draft" && i.image) { const problem = await setItem(i.id, "live"); if (problem) return problem; }
    return null;
  });
  const add = () => router.push(`/same-day/import?chain=${chain.id}`);
  const words = find.trim().toLowerCase(), shown = items.filter((i) => !words || `${i.name} ${i.sku}`.toLowerCase().includes(words)), ready = items.filter((i) => i.status === "draft" && i.image).length, bare = items.filter((i) => !i.image).length;

  return (
    <Screen scroll onRefresh={load}>
      <Header title={chain.name} onBack={goBack} />
      <Card testID="retailer-screen">
        <Logo name={chain.name} url={chain.logo} width="100%" height={96} />
        <Button title={chain.logo ? "Change the logo" : "Add the logo"} variant="secondary" size="md" className="mt-3" loading={busy === "logo"} onPress={() => void logo()} testID="retailer-logo-add" />
        {!chain.launch ? <Button title="Add it to the launch" className="mt-2" loading={busy === "launch"} onPress={() => void act("launch", () => setLaunch(chain.id, true))} testID="retailer-launch" />
          : chain.status === "live" ? <Button title="Pause this retailer" variant="ghost" size="md" className="mt-2" loading={busy === "chain"} onPress={() => void act("chain", () => setChain(chain.id, "paused"))} testID="retailer-pause" />
          : <Button title="Put it on sale" className="mt-2" loading={busy === "chain"} onPress={() => void act("chain", () => setChain(chain.id, "live"))} testID="retailer-live" />}
      </Card>
      <View className="mt-3">{said ? <Done>{said}</Done> : null}<Problem message={error} testID="retailer-error" /></View>
      <Pills label="Show" testID="retailer-tab" className="mb-4" options={[{ key: "items", label: `Items ${items.length}` }, { key: "branches", label: `Branches ${branches.length}` }]} selected={tab} onSelect={setTab} />
      {tab === "items" ? (
        <>
          <Button title="Add items from a file" size="md" onPress={add} testID="items-file" />
          {bare > 0 ? <Button title={`Add photos. ${bare} ${bare === 1 ? "needs" : "need"} one`} size="md" variant="secondary" className="mt-2" loading={busy === "photos"} onPress={() => void photos()} testID="items-photos" /> : null}
          {ready > 0 ? <Button title={`Put ${ready} on sale`} size="md" variant="secondary" className="mt-2" loading={busy === "all"} onPress={() => void sellAll()} testID="items-live" /> : null}
          {items.length > 8 ? <Input className="mt-4" label="Find an item" value={find} onChangeText={setFind} autoCorrect={false} testID="items-find" /> : null}
          {items.length === 0 ? <EmptyState testID="items-none" title="No items yet" body="The file needs sku, name, price, and url. An affiliate product feed works as it is." action={{ label: "Add items from a file", onPress: add }} /> : null}
          {shown.slice(0, SHOWN).map((i) => (
            <Card key={i.id} className="mt-3" testID={`item-${i.sku}`}>
              <View className="flex-row items-center" style={{ gap: 12 }}>
                <Photo url={i.image} size={56} radius={12} />
                <View className="flex-1"><Text variant="body">{i.name}</Text><Text variant="footnote">{[money(i.priceCents), i.detail, i.image ? (i.status === "live" ? "On sale" : "Not on sale") : i.photoProblem ?? "Needs a photo"].filter(Boolean).join(" · ")}</Text></View>
              </View>
              <View className="flex-row flex-wrap mt-2" style={{ gap: 8 }}>
                <Button title={i.image ? "New photo" : "Take a photo"} size="md" variant="secondary" loading={busy === `cam-${i.id}`} onPress={() => void act(`cam-${i.id}`, async () => { const p = await takePhoto(); return !p ? null : "problem" in p ? p.problem : photo(i, p.uri, true); })} testID={`item-camera-${i.sku}`} />
                {i.image ? <Button title={i.status === "live" ? "Take off sale" : "Put on sale"} size="md" variant="ghost" loading={busy === `sell-${i.id}`} onPress={() => void act(`sell-${i.id}`, () => setItem(i.id, i.status === "live" ? "hidden" : "live"))} testID={`item-sell-${i.sku}`} /> : null}
              </View>
            </Card>
          ))}
          {shown.length > SHOWN ? <Text variant="footnote" className="mt-3">{`Showing ${SHOWN} of ${shown.length}. Search to find another.`}</Text> : null}
        </>
      ) : branches.length === 0 ? <EmptyState testID="branches-none" title="No branches yet" body="Add them from a file on the Retailers page." action={{ label: "Go back", onPress: goBack }} /> : branches.map((b) => <BranchCard key={b.id} branch={b} onChange={load} />)}
    </Screen>
  );
}
