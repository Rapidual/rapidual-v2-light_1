import { useState } from "react";
import { View } from "react-native";
import { readCatalog, type CatalogFile } from "@rapidual/shared";
import { Button, Card, EmptyState, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { ShopHeader, money } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { saveProducts } from "@/partner/data";
import { Problem } from "@/partner/parts";
import { pickSpreadsheet } from "@/partner/pickFile";
import { currentStore, usePartner } from "@/partner/store";

const PEEK = 5, SHOWN_PROBLEMS = 20;
const count = (n: number) => `${n.toLocaleString()} ${n === 1 ? "product" : "products"}`;

/** Upload a file of products: pick it, see what we read, then save. Nothing is saved from a file with a mistake in it. */
export default function StoreUpload() {
  const goBack = useGoBack("/(partner)/store-products");
  const store = usePartner(currentStore);
  const [file, setFile] = useState<({ name: string } & CatalogFile) | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ added: number; updated: number } | null>(null);

  const pick = async () => {
    setError(null);
    const picked = await pickSpreadsheet();
    if (picked.ok) setFile({ name: picked.name, ...readCatalog(picked.text) });
    else setError(picked.message);
  };
  const save = async () => {
    if (!store || !file) return;
    setBusy(true);
    setError(null);
    setSaved(0);
    const { added, updated, problem } = await saveProducts(store.id, "csv", file.rows, setSaved);
    setBusy(false);
    if (problem) setError(added + updated > 0 ? `${count(added + updated)} saved so far. ${problem}` : problem);
    else setDone({ added, updated });
  };

  return (
    <Screen scroll>
      <ShopHeader title="Upload a file" onBack={goBack} />
      <View testID="store-upload-screen">
        {done ? (
          <EmptyState
            testID="upload-done" title={done.added > 0 ? `${count(done.added)} added` : `${count(done.updated)} updated`}
            body={[done.added > 0 && done.updated > 0 ? `${count(done.updated)} updated.` : "", done.added > 0 ? "New ones wait for you to check them. Then put them on sale." : "Prices and stock changed right away."].filter(Boolean).join(" ")}
            action={{ label: "See your products", onPress: goBack, testID: "upload-see" }}
          />
        ) : file && file.problems.length > 0 ? (
          <>
            <Text variant="title2" testID="upload-problems">{file.problems.length === 1 ? "One thing to fix" : `${file.problems.length.toLocaleString()} things to fix`}</Text>
            <Text variant="body" className="mt-1 mb-4">{`Nothing was saved. Fix ${file.name}, then pick it again.`}</Text>
            <ListGroup>{file.problems.slice(0, SHOWN_PROBLEMS).map((p, i) => <ListRow key={i} title={`Line ${p.line}`} detail={p.message} />)}</ListGroup>
            {file.problems.length > SHOWN_PROBLEMS ? <Text variant="footnote" className="mt-3">{`And ${(file.problems.length - SHOWN_PROBLEMS).toLocaleString()} more.`}</Text> : null}
            <Button title="Pick the file again" className="mt-5" onPress={() => void pick()} testID="upload-again" />
          </>
        ) : file ? (
          <>
            <Text variant="title2" testID="upload-ready">{`${count(file.rows.length)} in ${file.name}`}</Text>
            <Text variant="body" className="mt-1 mb-4">Check the first few. If they look right, save them all.</Text>
            <ListGroup>{file.rows.slice(0, PEEK).map((r) => <ListRow key={r.external_id} title={r.name} detail={r.stock === null ? undefined : r.stock === 0 ? "Sold out" : `${r.stock} in stock`} value={money(r.price_cents)} />)}</ListGroup>
            <View className="mt-5"><Problem message={error} testID="upload-error" /></View>
            <Button title={busy && saved > 0 ? `Saved ${saved.toLocaleString()}` : `Save ${count(file.rows.length)}`} loading={busy && saved === 0} disabled={busy} onPress={() => void save()} testID="upload-save" />
            <Button title="Pick another file" variant="ghost" className="mt-2" disabled={busy} onPress={() => void pick()} testID="upload-other" />
          </>
        ) : (
          <>
            <Card>
              <Text variant="headline">A spreadsheet saved as CSV</Text>
              <Text variant="body" className="mt-1">The first line names the columns. You need name and price. You can add id, description, stock, and image, which is a link to a photo.</Text>
              <Text variant="headline" className="mt-4">Or your Shopify export</Text>
              <Text variant="body" className="mt-1">In Shopify: Products, Export, CSV. Upload it as it is.</Text>
            </Card>
            <Text variant="body" className="mt-4 mb-4">Upload it again any time to change prices and stock. Keep the same id for each product, and nothing is added twice.</Text>
            <Problem message={error} testID="upload-error" />
            <Button title="Pick a file" onPress={() => void pick()} testID="upload-pick" />
          </>
        )}
      </View>
    </Screen>
  );
}
