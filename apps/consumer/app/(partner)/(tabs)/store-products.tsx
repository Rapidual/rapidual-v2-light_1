import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, EmptyState, ListGroup, Text, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { QtyPill } from "@/components/shop/ProductTile";
import { ProductPhoto, money } from "@/components/shop/ShopParts";
import { failure } from "@/lib/haptics";
import { PRODUCT_PAGE, fetchMyProducts, publishDrafts, type MyProduct, type MyStore, type ProductPage, type ProductStatus } from "@/partner/data";
import { Pills, Problem, WithStore } from "@/partner/parts";
import { findByName, setStock } from "@/partner/plus";
import { useShopPlus } from "@/shop/plus";

const LABEL: Record<ProductStatus, string> = { live: "For sale", draft: "To check", hidden: "Hidden" };
const EMPTY: Record<ProductStatus, string> = { live: "Nothing is for sale yet", draft: "Nothing to check", hidden: "Nothing is hidden" };

export default function StoreProducts() {
  return <WithStore title="Products">{(store) => <Products key={store.id} store={store} />}</WithStore>;
}


function Products({ store }: { store: MyStore }) {
  const router = useRouter();
  const { colors } = useTheme();
  const [tab, setTab] = useState<ProductStatus | null>(null);
  const [state, setState] = useState<{ status: "loading" | "error" } | ({ status: "ready"; tab: ProductStatus; pages: number } & ProductPage)>({ status: "loading" });
  const [busy, setBusy] = useState<"publish" | "more" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const large = useLargeText();
  const [query, setQuery] = useState("");
  const typed = query.trim().length >= 2 ? query.trim() : "";
  const [found, setFound] = useState<{ for: string; list: MyProduct[] | undefined } | null>(null);
  useEffect(() => {
    if (!typed) return;
    let current = true;
    const wait = setTimeout(() => void findByName(store.id, typed, 30).then((l) => { if (current) setFound({ for: typed, list: l }); }), 250);
    return () => { current = false; clearTimeout(wait); };
  }, [typed, query, store.id]);

  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    let want = tab ?? "live";
    let page = await fetchMyProducts(store.id, want, 0);
    // Start on whatever needs doing.
    if (page && tab === null && page.counts.draft > 0) { want = "draft"; page = await fetchMyProducts(store.id, want, 0); }
    if (mine !== asked.current) return;
    setState((was) => (page ? { status: "ready", tab: want, pages: 1, ...page } : was.status === "ready" ? was : { status: "error" }));
  }, [store.id, tab]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (state.status !== "ready") return <LoadState status={state.status} what="your products" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="products" />;
  const { counts, list } = state;
  const more = async () => {
    setBusy("more");
    const next = await fetchMyProducts(store.id, state.tab, state.pages);
    setBusy(null);
    if (!next) return setError("The rest didn't load. Try again.");
    setError(null);
    setState((s) => (s.status !== "ready" ? s : { ...s, pages: s.pages + 1, counts: next.counts, list: [...s.list, ...next.list.filter((p) => !s.list.some((x) => x.id === p.id))] }));
  };
  const publish = async () => {
    setBusy("publish");
    setError(await publishDrafts(store.id));
    setTab("live");
    await load();
    setBusy(null);
  };
  const add = (
    <>
      <Button title="Upload a file" variant={counts.live + counts.draft + counts.hidden === 0 ? "primary" : "secondary"} onPress={() => router.push("/store-upload")} testID="products-upload" />
      <Button title="Add one by hand" variant="secondary" className="mt-3" onPress={() => router.push("/product-edit")} testID="products-add" />
    </>
  );
  if (counts.live + counts.draft + counts.hidden === 0) {
    return (
      <Card testID="products-none">
        <Text variant="title2">Add what you sell</Text>
        <Text variant="body" className="mt-1 mb-4">Upload a spreadsheet or your Shopify export, or type them in one at a time.</Text>
        {add}
      </Card>
    );
  }
  const row = (p: MyProduct) => <ProductLine key={p.id} product={p} kind={store.category} onOpen={() => router.push(`/product-edit?id=${p.id}`)} onProblem={setError} />;
  return (
    <View testID="products-screen">
      <View className={large ? "mb-4" : "flex-row mb-4"} style={{ gap: 10 }}>
        <Button title="Scan stock" className={large ? "" : "flex-1"} onPress={() => router.push("/stock-scan")} testID="products-scan" />
        <Button title="Add one" variant="secondary" className={large ? "" : "flex-1"} onPress={() => router.push("/product-edit")} testID="products-add" />
      </View>
      <View className="flex-row items-center rounded-2xl bg-surface border border-line px-4 mb-4" style={{ minHeight: 52 }}>
        <Ionicons name="search" size={20} color={colors.ink3} />
        <TextInput
          value={query} onChangeText={setQuery} placeholder="Find a product" placeholderTextColor={colors.ink3} accessibilityLabel="Find a product" returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" testID="products-find"
          style={{ flex: 1, minWidth: 0, marginLeft: 10, paddingVertical: 12, color: colors.ink, fontSize: 17 }}
        />
      </View>
      {typed ? (
        <>
          <Problem message={error} testID="products-problem" />
          {!found || found.for !== typed ? <LoadState status="loading" what="matches" onRetry={() => undefined} testID="products-found" />
            : !found.list ? <LoadState status="error" what="matches" onRetry={() => setQuery((q) => `${q} `)} testID="products-found" />
              : found.list.length === 0 ? <EmptyState testID="products-none-found" title={`Nothing called ${typed}`} action={{ label: "Add it", onPress: () => router.push({ pathname: "/product-edit", params: { name: typed } }) }} secondary={{ label: "Show everything", onPress: () => setQuery("") }} />
                : <ListGroup>{found.list.map(row)}</ListGroup>}
        </>
      ) : <>
      <Pills label="Show" options={(["live", "draft", "hidden"] as const).map((s) => ({ key: s, label: `${LABEL[s]}, ${counts[s].toLocaleString()}` }))} selected={state.tab} onSelect={(k) => setTab(k as ProductStatus)} testID="products-tab" className="mb-4" />
      {state.tab === "draft" && counts.draft > 0 ? (
        <Card className="mb-4" testID="products-check">
          <Text variant="headline">Look these over, then put them on sale</Text>
          <Button title={counts.draft === 1 ? "Put it on sale" : `Put all ${counts.draft.toLocaleString()} on sale`} className="mt-3" loading={busy === "publish"} onPress={() => void publish()} testID="products-publish" />
        </Card>
      ) : null}
      <Problem message={error} testID="products-problem" />
      {list.length === 0 ? <EmptyState testID="products-empty" title={EMPTY[state.tab]} action={{ label: "Upload a file", onPress: () => router.push("/store-upload") }} /> : (
        <ListGroup>
          {list.map(row)}
        </ListGroup>
      )}
      {list.length < counts[state.tab] && list.length >= state.pages * PRODUCT_PAGE ? <Button title="Show more" variant="secondary" className="mt-4" loading={busy === "more"} onPress={() => void more()} testID="products-more" /> : null}
      <Button title="Upload a file" variant="ghost" className="mt-4" onPress={() => router.push("/store-upload")} testID="products-upload" />
      </>}
    </View>
  );
}

const SAVE_MS = 700;
/** One product: its picture, its price, and how many are on the shelf. The count saves itself a moment after the last tap. */
function ProductLine({ product: p, kind, onOpen, onProblem }: { product: MyProduct; kind: string; onOpen: () => void; onProblem: (message: string | null) => void }) {
  const large = useLargeText();
  const { colors } = useTheme();
  const plus = useShopPlus();
  const [have, setHave] = useState(p.stock);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(p.stock);
  // A sale or another phone can change it. Only a tap still on its way out is newer than that.
  useEffect(() => { if (!waiting.current) { saved.current = p.stock; setHave(p.stock); } }, [p.stock]);
  const send = useCallback(async (n: number) => {
    waiting.current = null;
    const failed = await setStock(p.id, n);
    if (failed) { failure(); setHave(saved.current); onProblem(`${p.name}: ${failed}`); }
    else { saved.current = n; onProblem(null); }
  }, [p.id, p.name, onProblem]);
  const latest = useRef(have);
  useEffect(() => { latest.current = have; }, [have]);
  // Leaving the screen sends it now.
  useEffect(() => () => { if (waiting.current) { clearTimeout(waiting.current); if (latest.current !== null) void send(latest.current); } }, [send]);
  const change = (n: number) => { setHave(n); if (waiting.current) clearTimeout(waiting.current); waiting.current = setTimeout(() => void send(n), SAVE_MS); };
  // A shop system counts its own.
  const counts = plus && have !== null && !p.blocked && (p.source === "manual" || p.source === "csv");
  const says = p.blocked ? `Taken down: ${p.blocked}` : have === null ? "Not counted" : have === 0 ? "Sold out" : counts && !large ? "In stock" : `${have} in stock`;
  return (
    <View className={large ? "px-4 py-3" : "flex-row items-center px-4 py-3"} style={{ gap: 10 }}>
      <Pressable onPress={onOpen} testID={`mine-${p.id}`} accessibilityRole="button" accessibilityLabel={`${p.name}, ${money(p.priceCents)}, ${p.blocked ? says : have === null ? "not counted" : have === 0 ? "sold out" : `${have} in stock`}`} className="flex-1 flex-row items-center active:opacity-70" style={{ minHeight: 56 }}>
        {large ? null : <View className="mr-3"><ProductPhoto url={p.imageUrl} size={52} kind={kind} /></View>}
        <View className="flex-1">
          <Text variant="headline" numberOfLines={large ? undefined : 2}>{p.name}</Text>
          <Text variant="footnote" className={`mt-0.5 ${have === 0 || p.blocked ? "text-danger" : ""}`}>{`${money(p.priceCents)} · ${says}`}</Text>
        </View>
      </Pressable>
      {counts ? <QtyPill shelf qty={have} most={9999} name={p.name} onChange={change} testID={`stock-${p.id}`} /> : <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
    </View>
  );
}
