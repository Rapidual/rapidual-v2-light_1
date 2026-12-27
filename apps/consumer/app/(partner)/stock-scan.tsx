import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { Button, Card, Input, ListGroup, ListRow, Screen, Stepper, Text } from "@rapidual/ui";
import { ScanCamera } from "@/components/ScanCamera";
import { ShopHeader, money } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { failure, success, tick } from "@/lib/haptics";
import type { MyProduct } from "@/partner/data";
import { Done, Problem } from "@/partner/parts";
import { cleanBarcode, fetchLow, findByBarcode, findByName, setStock } from "@/partner/plus";
import { currentStore, usePartner } from "@/partner/store";

/** Walk the shelf: scan it, set how many, scan the next one. */
export default function StockScan() {
  const goBack = useGoBack("/(partner)/store-products");
  const router = useRouter();
  const store = usePartner(currentStore);
  const [permission, ask] = useCameraPermissions();
  const [found, setFound] = useState<{ code: string; product: MyProduct | null } | null>(null);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const busy = useRef(false);
  const [low, setLow] = useState<MyProduct[]>([]);
  const storeId = store?.id;
  useEffect(() => { if (storeId && !found) void fetchLow(storeId).then(setLow); }, [storeId, found]);
  const camera = Platform.OS !== "web" && permission?.granted === true;
  useEffect(() => { if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) void ask(); }, [permission, ask]);

  const look = useCallback(async (raw: string) => {
    const code = cleanBarcode(raw);
    if (!store || busy.current) return;
    if (!code) { setProblem("That doesn't look like a barcode."); return; }
    busy.current = true;
    setLooking(true);
    setSaved(null);
    const product = await findByBarcode(store.id, code);
    busy.current = false;
    setLooking(false);
    if (product === undefined) { failure(); setProblem("That didn't load. Try again."); return; }
    success();
    setProblem(null);
    setTyped("");
    setFound({ code, product });
  }, [store]);
  const next = (said: string | null) => { setFound(null); setSaved(said); };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <ShopHeader title="Count stock" onBack={goBack} />
        <View testID="stock-scan-screen">
          {saved ? <Done>{saved}</Done> : null}
          <Problem message={problem} testID="scan-problem" />
          {!store ? null : !found ? (
            <>
              {camera ? (
                <View className="mb-4"><ScanCamera label="Camera. Point it at a barcode." types={["ean13", "ean8", "upc_a", "upc_e", "code128", "code39", "qr"]} looking={looking} height={300} onCode={(code) => void look(code)} testID="scan" /></View>
              ) : Platform.OS === "web" ? null : <Text variant="body" className="mb-4">Camera access is off. Type the number, or allow the camera in Settings.</Text>}
              <Input label={camera ? "Or type the number under the barcode" : "The number under the barcode"} value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => void look(typed)} testID="scan-code" />
              <Button title="Find it" variant={camera ? "secondary" : "primary"} disabled={!typed.trim()} onPress={() => void look(typed)} testID="scan-find" />
              {low.length > 0 ? (
                <View testID="scan-low">
                  <Text variant="title2" accessibilityRole="header" className="mt-7 mb-3">Almost out</Text>
                  <ListGroup>{low.map((p) => <ListRow key={p.id} title={p.name} value={p.stock === 0 ? "Sold out" : `${p.stock} left`} onPress={() => { setSaved(null); setFound({ code: "", product: p }); }} testID={`low-${p.id}`} />)}</ListGroup>
                </View>
              ) : null}
            </>
          ) : found.product
            ? <Count key={found.product.id} product={found.product} onDone={next} />
            : <Unknown storeId={store.id} code={found.code} onBack={() => next(null)} onNew={() => router.push({ pathname: "/product-edit", params: { code: found.code } })} onLinked={next} />}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Count({ product, code = null, onDone }: { product: MyProduct; /** Set when this barcode is new to this product. */ code?: string | null; onDone: (said: string | null) => void }) {
  const [have, setHave] = useState(product.stock ?? 0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (stock: number | null) => {
    setBusy(true);
    const failed = await setStock(product.id, stock, code);
    setBusy(false);
    setProblem(failed);
    if (failed) { failure(); return; }
    success();
    onDone(stock === null ? `${product.name} isn't counted now.` : `${product.name}: ${stock === 0 ? "sold out" : `${stock} in stock`}.`);
  };
  return (
    <Card testID="scan-count">
      <Text variant="title2">{product.name}</Text>
      <Text variant="body" className="mt-1">{`${money(product.priceCents)}${product.status === "live" ? "" : ", not on sale"}`}</Text>
      <View className="mt-5 items-center"><Stepper value={have} min={0} max={9999} onChange={setHave} label={`How many of ${product.name} do you have`} testID="scan-have" /></View>
      {/* A case or a dozen, without tapping twelve times. */}
      <View className="flex-row flex-wrap justify-center mt-4 mb-5" style={{ gap: 8 }}>
        {[0, 5, 10, 12, 24].map((n) => (
          <Pressable key={n} onPress={() => { tick(); setHave(n); }} accessibilityRole="button" accessibilityLabel={n === 0 ? "None left" : `Set to ${n}`} accessibilityState={{ selected: have === n }} testID={`scan-set-${n}`} className={`rounded-full px-4 items-center justify-center border active:opacity-70 ${have === n ? "border-primary bg-primary-soft" : "border-line bg-surface"}`} style={{ minHeight: 44, minWidth: 52 }}>
            <Text variant="subhead" style={{ fontWeight: "600" }}>{n === 0 ? "None" : n}</Text>
          </Pressable>
        ))}
      </View>
      <Problem message={problem} testID="count-problem" />
      <Button title={have === 0 ? "Save as sold out" : "Save, and scan the next one"} loading={busy} onPress={() => void save(have)} testID="scan-save" />
      <Button title="Skip" variant="ghost" size="md" className="mt-2" disabled={busy} onPress={() => onDone(null)} testID="scan-skip" />
    </Card>
  );
}

function Unknown({ storeId, code, onNew, onBack, onLinked }: { storeId: string; code: string; onNew: () => void; onBack: () => void; onLinked: (said: string | null) => void }) {
  const [name, setName] = useState("");
  const [list, setList] = useState<MyProduct[]>([]);
  const [picked, setPicked] = useState<MyProduct | null>(null);
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => void findByName(storeId, name).then((l) => { if (current && l) setList(l); }), 250);
    return () => { current = false; clearTimeout(wait); };
  }, [storeId, name]);
  if (picked) return <Count product={picked} code={code} onDone={onLinked} />;
  return (
    <Card testID="scan-unknown">
      <Text variant="title2">This one's new</Text>
      <Text variant="body" className="mt-1">{`Nothing here has barcode ${code}. If you already sell it, find it once and we'll remember.`}</Text>
      <Input className="mt-4" label="Its name in your products" value={name} onChangeText={setName} testID="scan-name" />
      {list.length > 0 ? <ListGroup className="mb-4">{list.map((p) => <ListRow key={p.id} title={p.name} detail={money(p.priceCents)} onPress={() => setPicked(p)} testID={`scan-pick-${p.id}`} />)}</ListGroup> : null}
      <Button title="Add it as a new product" onPress={onNew} testID="scan-new" />
      <Button title="Scan something else" variant="ghost" size="md" className="mt-2" onPress={onBack} testID="scan-back" />
    </Card>
  );
}
