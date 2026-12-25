import { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, EmptyState, ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { money } from "@/components/shop/ShopParts";
import { PRODUCT_PAGE, fetchMyProducts, publishDrafts, type MyProduct, type MyStore, type ProductPage, type ProductStatus } from "@/partner/data";
import { Pills, Problem, WithStore } from "@/partner/parts";

const LABEL: Record<ProductStatus, string> = { live: "For sale", draft: "To check", hidden: "Hidden" };
const EMPTY: Record<ProductStatus, string> = { live: "Nothing is for sale yet", draft: "Nothing to check", hidden: "Nothing is hidden" };

export default function StoreProducts() {
  return <WithStore title="Products">{(store) => <Products key={store.id} store={store} />}</WithStore>;
}

function detail(p: MyProduct): string {
  if (p.blocked) return `Taken down: ${p.blocked}`;
  return p.stock === null ? money(p.priceCents) : `${money(p.priceCents)} · ${p.stock === 0 ? "Sold out" : `${p.stock} in stock`}`;
}

function Products({ store }: { store: MyStore }) {
  const router = useRouter();
  const { colors } = useTheme();
  const [tab, setTab] = useState<ProductStatus | null>(null);
  const [state, setState] = useState<{ status: "loading" | "error" } | ({ status: "ready"; tab: ProductStatus; pages: number } & ProductPage)>({ status: "loading" });
  const [busy, setBusy] = useState<"publish" | "more" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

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
  return (
    <View testID="products-screen">
      <Button title="Scan to count stock" className="mb-4" onPress={() => router.push("/stock-scan")} testID="products-scan" />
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
          {list.map((p) => <ListRow key={p.id} testID={`mine-${p.id}`} title={p.name} detail={detail(p)} trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={() => router.push(`/product-edit?id=${p.id}`)} />)}
        </ListGroup>
      )}
      {list.length < counts[state.tab] && list.length >= state.pages * PRODUCT_PAGE ? <Button title="Show more" variant="secondary" className="mt-4" loading={busy === "more"} onPress={() => void more()} testID="products-more" /> : null}
      <View className="mt-6">{add}</View>
    </View>
  );
}
