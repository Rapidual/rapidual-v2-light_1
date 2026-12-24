import { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { priceCents } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { ProductPhoto, ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchMyProduct, saveProducts, setProductStatus, type MyProduct, type MyStore } from "@/partner/data";
import { Problem } from "@/partner/parts";
import { currentStore, usePartner } from "@/partner/store";

/** One product: add it, change it, or take it off sale. */
export default function ProductEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const goBack = useGoBack("/(partner)/store-products");
  const store = usePartner(currentStore);
  const [state, setState] = useState<{ status: "loading" | "error" | "missing" } | { status: "ready"; product: MyProduct | null }>(id ? { status: "loading" } : { status: "ready", product: null });
  const load = useCallback(async () => {
    if (!id) return;
    const found = await fetchMyProduct(id);
    setState(found ? { status: "ready", product: found } : { status: found === null ? "missing" : "error" });
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <ShopHeader title={id ? "Change product" : "Add a product"} onBack={goBack} />
        {state.status === "missing" || (state.status === "ready" && !store) ? <EmptyState testID="mine-missing" title="We can't find that product" action={{ label: "See your products", onPress: goBack }} />
          : state.status !== "ready" ? <LoadState status={state.status} what="this product" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="mine" />
            : store ? <Form store={store} product={state.product} onDone={goBack} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Form({ store, product, onDone }: { store: MyStore; product: MyProduct | null; onDone: () => void }) {
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(product ? (product.priceCents / 100).toFixed(2) : "");
  const [stock, setStock] = useState(product?.stock === null || !product ? "" : String(product.stock));
  const [about, setAbout] = useState(product?.description ?? "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"save" | "status" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Saving twice is one product.
  const [externalId] = useState(() => product?.externalId ?? randomUUID());
  const cents = priceCents(price);
  const badName = name.trim().length < 2, badPrice = cents === null || cents < 1 || cents > 1_000_000, badStock = stock.trim() !== "" && !/^\d{1,5}$/.test(stock.trim());

  const save = async () => {
    setTried(true);
    setError(null);
    if (badName || badPrice || badStock || cents === null) return;
    setBusy("save");
    // Shop systems write their own rows. Here it's a file or typed in.
    const source = product?.source === "csv" ? "csv" : "manual";
    const { problem } = await saveProducts(store.id, source, [{ external_id: externalId, name: name.trim(), description: about.trim() || null, price_cents: cents, image_url: product?.imageUrl ?? null, stock: stock.trim() === "" ? null : Number(stock) }]);
    setBusy(null);
    if (problem) setError("That didn't save. Try again.");
    else onDone();
  };
  const flip = async (status: "live" | "hidden") => {
    if (!product) return;
    setBusy("status");
    setError(null);
    const problem = await setProductStatus(store.id, [product.id], status);
    setBusy(null);
    if (problem) setError(problem);
    else onDone();
  };
  const synced = product !== null && product.source !== "manual" && product.source !== "csv";
  return (
    <View testID="product-edit-screen">
      {product?.imageUrl ? <View className="mb-5"><ProductPhoto url={product.imageUrl} size={200} wide /></View> : null}
      {product?.blocked ? <Card className="mb-5" testID="mine-blocked"><Text variant="headline">We took this down</Text><Text variant="body" className="mt-1">{product.blocked}</Text></Card> : null}
      {synced ? <Text variant="body" className="mb-5" testID="mine-synced">This comes from your shop system. Change it there, and it updates here.</Text> : (
        <>
          <Input label="Name" value={name} onChangeText={setName} maxLength={120} error={tried && badName ? "Enter a name" : undefined} testID="mine-name" />
          <Input label="Price" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="12.50" maxLength={12} error={tried && badPrice ? "Enter a price, like 12.50" : undefined} testID="mine-price" />
          <Input label="How many do you have? (optional)" value={stock} onChangeText={setStock} keyboardType="number-pad" maxLength={5} error={tried && badStock ? "Enter a whole number, or leave it empty" : undefined} testID="mine-stock" />
          <Text variant="footnote" className="-mt-2 mb-4">Leave it empty if you don't count it. 0 shows as sold out.</Text>
          <Input label="About it (optional)" value={about} onChangeText={setAbout} maxLength={1000} multiline testID="mine-about" />
        </>
      )}
      <Problem message={error} testID="mine-error" />
      {synced ? null : <Button title={product ? "Save" : "Add product"} loading={busy === "save"} disabled={busy === "status"} onPress={() => void save()} testID="mine-save" />}
      {!product ? <Text variant="footnote" className="mt-3">It waits under "To check" until you put it on sale.</Text> : product.blocked ? null : product.status === "live"
        ? <Button title="Take it off sale" variant="secondary" className="mt-3" loading={busy === "status"} disabled={busy === "save"} onPress={() => void flip("hidden")} testID="mine-hide" />
        : <Button title="Put it on sale" variant="secondary" className="mt-3" loading={busy === "status"} disabled={busy === "save"} onPress={() => void flip("live")} testID="mine-publish" />}
    </View>
  );
}
