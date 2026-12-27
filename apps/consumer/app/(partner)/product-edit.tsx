import { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { priceCents } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text, useLargeText } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { ProductPhoto, ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchMyProduct, publishAdded, saveProducts, setProductStatus, type MyProduct, type MyStore } from "@/partner/data";
import { Problem } from "@/partner/parts";
import { cleanBarcode } from "@/partner/plus";
import { pickProductPhoto, uploadProductPhoto } from "@/partner/photo";
import { currentStore, usePartner } from "@/partner/store";
import { failure, outcome, success } from "@/lib/haptics";

/** One product: add it, change it, or take it off sale. */
export default function ProductEdit() {
  const { id, code, name: wanted } = useLocalSearchParams<{ id?: string; code?: string; name?: string }>();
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
            : store ? <Form store={store} product={state.product} code={code} wanted={wanted} onDone={goBack} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Form({ store, product, code, wanted, onDone }: { store: MyStore; product: MyProduct | null; /** The barcode they just scanned. */ code?: string; /** What shoppers searched for. */ wanted?: string; onDone: () => void }) {
  const large = useLargeText();
  const [name, setName] = useState(product?.name ?? (wanted ? wanted.charAt(0).toUpperCase() + wanted.slice(1) : ""));
  const [price, setPrice] = useState(product ? (product.priceCents / 100).toFixed(2) : "");
  const [stock, setStock] = useState(product?.stock === null || !product ? "" : String(product.stock));
  const [about, setAbout] = useState(product?.description ?? "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"save" | "sell" | "status" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `sent` is where a picked photo already went, so trying again doesn't send it twice.
  const [photo, setPhoto] = useState<{ uri: string | null; sent: string | null }>({ uri: product?.imageUrl ?? null, sent: product?.imageUrl ?? null });
  const [photoError, setPhotoError] = useState<string | null>(null);
  const pick = async (from: "camera" | "library") => {
    setPhotoError(null);
    const got = await pickProductPhoto(from);
    if (got && "problem" in got) setPhotoError(got.problem);
    else if (got) setPhoto({ uri: got.uri, sent: null });
  };
  // Saving twice is one product.
  const [externalId] = useState(() => product?.externalId ?? cleanBarcode(code ?? "") ?? randomUUID());
  const cents = priceCents(price);
  const badName = name.trim().length < 2, badPrice = cents === null || cents < 1 || cents > 1_000_000, badStock = stock.trim() !== "" && !/^\d{1,5}$/.test(stock.trim());

  const save = async (sell: boolean) => {
    setTried(true);
    setError(null);
    if (badName || badPrice || badStock || cents === null) return;
    setBusy(sell ? "sell" : "save");
    let image = photo.sent;
    if (photo.uri && !image) {
      const put = await uploadProductPhoto(store.id, photo.uri);
      if ("problem" in put) {
        setBusy(null);
        setPhotoError(put.problem);
        return;
      }
      image = put.url;
      setPhoto({ uri: photo.uri, sent: image });
    }
    // Shop systems write their own rows. Here it's a file or typed in.
    const source = product?.source === "csv" ? "csv" : "manual";
    const { problem } = await saveProducts(store.id, source, [{ external_id: externalId, name: name.trim(), description: about.trim() || null, price_cents: cents, image_url: image ?? (product?.imageUrl ? "" : null), stock: stock.trim() === "" ? null : Number(stock) }]);
    // Saved. If putting it on sale fails, trying again saves the same product and sells it.
    const unsold = !problem && sell ? await publishAdded(store.id, externalId) : null;
    setBusy(null);
    if (problem || unsold) { failure(); setError(problem ? "That didn't save. Try again." : unsold); }
    else { success(); onDone(); }
  };
  const flip = async (status: "live" | "hidden") => {
    if (!product) return;
    setBusy("status");
    setError(null);
    const problem = outcome(await setProductStatus(store.id, [product.id], status));
    setBusy(null);
    if (problem) setError(problem);
    else onDone();
  };
  const synced = product !== null && product.source !== "manual" && product.source !== "csv";
  return (
    <View testID="product-edit-screen">
      {photo.uri ? <View className="mb-3"><ProductPhoto url={photo.uri} size={200} wide kind={store.category} /></View> : null}
      {product?.blocked ? <Card className="mb-5" testID="mine-blocked"><Text variant="headline">We took this down</Text><Text variant="body" className="mt-1">{product.blocked}</Text></Card> : null}
      {synced ? <Text variant="body" className="mb-5" testID="mine-synced">This comes from your shop system. Change it there, and it updates here.</Text> : (
        <>
          <View className={large ? "mb-5" : "flex-row flex-wrap mb-5"} style={{ gap: 8 }}>
            <Button title="Take a photo" variant="secondary" size="md" disabled={busy !== null} onPress={() => void pick("camera")} testID="mine-photo-take" />
            <Button title="Choose a photo" variant="secondary" size="md" disabled={busy !== null} onPress={() => void pick("library")} testID="mine-photo-choose" />
            {photo.uri ? <Button title="Remove photo" variant="ghost" size="md" disabled={busy !== null} onPress={() => { setPhoto({ uri: null, sent: null }); setPhotoError(null); }} testID="mine-photo-remove" /> : null}
          </View>
          <Problem message={photoError} testID="mine-photo-error" />
          <Input label="Name" value={name} onChangeText={setName} maxLength={120} autoFocus={!product && !name} returnKeyType="next" error={tried && badName ? "Enter a name" : undefined} testID="mine-name" />
          <Input label="Price" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="12.50" maxLength={12} error={tried && badPrice ? "Enter a price, like 12.50" : undefined} testID="mine-price" />
          <Input label="How many do you have? (optional)" value={stock} onChangeText={setStock} keyboardType="number-pad" maxLength={5} error={tried && badStock ? "Enter a whole number, or leave it empty" : undefined} testID="mine-stock" />
          <Text variant="footnote" className="-mt-2 mb-4">Leave it empty if you don't count it. 0 shows as sold out.</Text>
          <Input label="About it (optional)" value={about} onChangeText={setAbout} maxLength={1000} multiline testID="mine-about" />
        </>
      )}
      <Problem message={error} testID="mine-error" />
      {synced ? null : product
        ? <Button title="Save" loading={busy === "save"} disabled={busy === "status"} onPress={() => void save(false)} testID="mine-save" />
        : <Button title="Add and put on sale" loading={busy === "sell"} disabled={busy === "save"} onPress={() => void save(true)} testID="mine-sell" />}
      {!product ? <Button title="Save for later" variant="secondary" className="mt-3" loading={busy === "save"} disabled={busy === "sell"} onPress={() => void save(false)} testID="mine-save" /> : product.blocked ? null : product.status === "live"
        ? <Button title="Take it off sale" variant="secondary" className="mt-3" loading={busy === "status"} disabled={busy === "save"} onPress={() => void flip("hidden")} testID="mine-hide" />
        : <Button title="Put it on sale" variant="secondary" className="mt-3" loading={busy === "status"} disabled={busy === "save"} onPress={() => void flip("live")} testID="mine-publish" />}
    </View>
  );
}
