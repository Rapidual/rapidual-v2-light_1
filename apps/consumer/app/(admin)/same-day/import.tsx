import { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { readRetailItems, type CatalogProblem, type RetailItemRow } from "@rapidual/shared";
import { Button, Card, EmptyState, ListGroup, ListRow, Screen, Text, useLargeText } from "@rapidual/ui";
import { copyPhotos, fetchItems, publishItems, reviewItems, saveItems, type AdminItem } from "@/admin/sameday/data";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Done, Problem } from "@/partner/parts";
import { pickSpreadsheet } from "@/partner/pickFile";
import { Header, ItemTile, money } from "@/sameday/parts";

interface File { name: string; good: RetailItemRow[]; refused: { name: string; reason: string }[]; problems: CatalogProblem[]; tooMuch: number }
type Step = { at: "pick" } | { at: "check"; file: File } | { at: "photos"; skus: Set<string>; left: number | null } | { at: "look"; items: AdminItem[] } | { at: "done"; count: number };
const PEEK = 6;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** A retailer's items, from a file to the shelf: check it, copy the photos, look at the grid, then put it on sale. */
export default function ImportItems() {
  const { chain = "" } = useLocalSearchParams<{ chain: string }>();
  const router = useRouter();
  const large = useLargeText();
  const goBack = useGoBack("/(admin)/same-day/stores");
  const [step, setStep] = useState<Step>({ at: "pick" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = useRef(true);
  useFocusEffect(useCallback(() => { here.current = true; return () => { here.current = false; }; }, []));

  const pick = async () => {
    setError(null);
    const picked = await pickSpreadsheet();
    if (!picked.ok) { setError(picked.message); return; }
    setBusy(true);
    const read = readRetailItems(picked.text), blocked = await reviewItems(chain, read.rows);
    setBusy(false);
    if (!blocked) { setError("We couldn't check that file. Check your connection and try again."); return; }
    setStep({ at: "check", file: { name: picked.name, good: read.rows.filter((_, i) => !blocked.has(i)), refused: [...blocked].map(([i, reason]) => ({ name: read.rows[i]!.name, reason })), problems: read.problems, tooMuch: read.tooMuch } });
  };
  const look = async (skus: Set<string>) => {
    const items = await fetchItems(chain);
    if (!items) { setError("The items didn't load. Try again."); return; }
    setError(null);
    setStep({ at: "look", items: items.filter((i) => skus.has(i.sku)) });
  };
  /** Until there are none left. Leaving stops it, and coming back to the file picks up where it was. */
  const copy = async (skus: Set<string>) => {
    setBusy(true);
    setError(null);
    for (let got = await copyPhotos(chain); here.current; got = await copyPhotos(chain)) {
      if (!got) { setError("The photos stopped partway. Try again to finish."); setBusy(false); return; }
      setStep({ at: "photos", skus, left: got.left });
      if (got.left === 0) break;
    }
    await look(skus);
    setBusy(false);
  };
  const save = async (file: File) => {
    setBusy(true);
    const problem = outcome(await saveItems(chain, file.good));
    setError(problem);
    if (problem) { setBusy(false); return; }
    const skus = new Set(file.good.map((r) => r.sku));
    setStep({ at: "photos", skus, left: null });
    await copy(skus);
  };
  const publish = async (items: AdminItem[]) => {
    setBusy(true);
    const got = await publishItems(chain, items.map((i) => i.id));
    setBusy(false);
    if ("problem" in got) setError(outcome(got.problem)); else setStep({ at: "done", count: got.count });
  };

  return (
    <Screen scroll>
      <Header title="Add items" onBack={goBack} />
      <View testID="import-screen">
        {step.at === "pick" ? (
          <>
            <Card>
              <Text variant="headline">A spreadsheet, or a product feed</Text>
              <Text variant="body" className="mt-1">Save it as a CSV. It needs a SKU, name, price, and link for each item. A link to its photo lets us copy the photo too. A feed from an affiliate network works as it is.</Text>
              <Text variant="body" className="mt-3">You&apos;ll see how it looks before anything goes on sale.</Text>
            </Card>
            <View className="mt-4"><Problem message={error} testID="import-error" /></View>
            <Button title="Pick a file" loading={busy} onPress={() => void pick()} testID="import-pick" />
          </>
        ) : step.at === "check" ? <Check file={step.file} busy={busy} error={error} onSave={() => void save(step.file)} onAgain={() => { setStep({ at: "pick" }); void pick(); }} />
          : step.at === "photos" ? (
            <Card testID="import-photos">
              <Text variant="headline">Copying the photos</Text>
              <Text variant="body" className="mt-1" accessibilityLiveRegion="polite">{step.left === null ? "The items are saved. This can take a minute." : step.left > 0 ? `${count(step.left, "photo")} to go` : "Almost done"}</Text>
              <View className="mt-3"><Problem message={error} testID="import-error" /></View>
              {error ? <Button title="Try again" loading={busy} onPress={() => void copy(step.skus)} testID="import-retry" /> : null}
              {error ? <Button title="Go on without them" variant="ghost" className="mt-2" onPress={() => void look(step.skus)} testID="import-skip" /> : null}
            </Card>
          ) : step.at === "look" ? <Look items={step.items} busy={busy} error={error} large={large} onPublish={(items) => void publish(items)} onLater={goBack} />
            : <EmptyState testID="import-done" title={step.count > 0 ? `${count(step.count, "item")} on sale` : "Prices are up to date"} body="Shoppers see them once the retailer itself is on sale." action={{ label: "See the retailer", onPress: () => router.replace(`/same-day/${chain}`), testID: "import-see" }} />}
      </View>
    </Screen>
  );
}

function Check({ file: f, busy, error, onSave, onAgain }: { file: File; busy: boolean; error: string | null; onSave: () => void; onAgain: () => void }) {
  const bare = f.good.filter((r) => !r.image).length;
  const list = (title: string, note: string, rows: { key: string; title: string; detail: string }[], id: string) => rows.length === 0 ? null : (
    <View className="mt-5" testID={id}>
      <Text variant="title2" accessibilityRole="header">{title}</Text>
      <Text variant="footnote" className="mt-1 mb-2">{note}</Text>
      <ListGroup>{rows.slice(0, PEEK).map((r) => <ListRow key={r.key} title={r.title} detail={r.detail} />)}</ListGroup>
      {rows.length > PEEK ? <Text variant="footnote" className="mt-2">{`And ${count(rows.length - PEEK, "more", "more")}.`}</Text> : null}
    </View>
  );
  return (
    <View testID="import-check">
      <Text variant="title2" accessibilityRole="header">{`${count(f.good.length, "item")} ready in ${f.name}`}</Text>
      <Text variant="body" className="mt-1">{[f.tooMuch > 0 ? `${count(f.tooMuch, "more costs", "more cost")} too much for one order, so we left ${f.tooMuch === 1 ? "it" : "them"} out.` : null, bare > 0 ? `${count(bare, "has", "have")} no photo link. You can add those photos later.` : null].filter(Boolean).join(" ") || "Every one has a photo link."}</Text>
      {list("We won't sell these", "They're left out. This goes by their names and categories, so look over the rest too.", f.refused.map((r, i) => ({ key: `${r.name}-${i}`, title: r.name, detail: r.reason })), "import-refused")}
      {list("Lines to fix", "They're left out too. Fix the file and add it again to get them.", f.problems.map((p) => ({ key: `${p.line}`, title: `Line ${p.line}`, detail: p.message })), "import-problems")}
      {list("Ready", "Check the first few.", f.good.map((r) => ({ key: r.sku, title: r.name, detail: [money(r.price_cents), r.category].join(" · ") })), "import-good")}
      <View className="mt-5"><Problem message={error} testID="import-error" /></View>
      {f.good.length > 0 ? <Button title={`Save ${count(f.good.length, "item")}`} loading={busy} onPress={onSave} testID="import-save" /> : null}
      <Button title="Pick another file" variant="ghost" className="mt-2" disabled={busy} onPress={onAgain} testID="import-again" />
    </View>
  );
}

/** The shelf the way a shopper would see it. */
function Look({ items, busy, error, large, onPublish, onLater }: { items: AdminItem[]; busy: boolean; error: string | null; large: boolean; onPublish: (items: AdminItem[]) => void; onLater: () => void }) {
  const [all, setAll] = useState(false);
  const good = items.filter((i) => i.image), bad = items.filter((i) => !i.image), fresh = good.filter((i) => i.status !== "live"), shown = all ? good : good.slice(0, 20);
  return (
    <View testID="import-look">
      <Text variant="title2" accessibilityRole="header">How it will look</Text>
      {bad.length > 0 ? <Text variant="body" className="mt-1">{`${count(bad.length, "item isn't", "items aren't")} here yet. ${bad.length === 1 ? "It needs" : "They need"} a good photo.`}</Text> : <View className="mt-1"><Done>Every photo made it.</Done></View>}
      <View className="flex-row flex-wrap justify-between mt-4" style={{ rowGap: 22 }}>{shown.map((i) => <ItemTile key={i.id} still width={large ? 320 : "48%"} item={{ id: i.id, chainId: "", name: i.name, detail: i.detail, category: i.category, priceCents: i.priceCents, image: i.image, maxQty: 1 }} />)}</View>
      {!all && good.length > shown.length ? <Button title={`See all ${good.length}`} variant="ghost" className="mt-3" onPress={() => setAll(true)} testID="import-all" /> : null}
      {bad.length > 0 ? <View className="mt-6" testID="import-bad"><Text variant="title2" accessibilityRole="header" className="mb-2">Needs a photo</Text><ListGroup>{bad.slice(0, PEEK).map((i) => <ListRow key={i.id} title={i.name} detail={i.photoProblem ?? "The file had no link for it."} />)}</ListGroup>{bad.length > PEEK ? <Text variant="footnote" className="mt-2">{`And ${bad.length - PEEK} more.`}</Text> : null}</View> : null}
      <View className="mt-6"><Problem message={error} testID="import-error" /></View>
      <Button title={fresh.length > 0 ? `Put ${count(fresh.length, "item")} on sale` : "Done"} loading={busy} onPress={() => (fresh.length > 0 ? onPublish(fresh) : onLater())} testID="import-publish" />
      {fresh.length > 0 ? <Button title="Not yet" variant="ghost" className="mt-2" disabled={busy} onPress={onLater} testID="import-later" /> : null}
    </View>
  );
}
