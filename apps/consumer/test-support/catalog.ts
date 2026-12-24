import { useRetailCatalog } from "@/store/retailCatalog";

/** Loads the products the cart tests buy, as retail_products would. */
export function stockCatalog(): void {
  const row = (id: string, name: string, unitPriceCents: number) => ({ id, retailerId: "walmart", name, unitPriceCents });
  const rows = [row("wm1", "Milk", 348), row("wm2", "Eggs", 299)];
  useRetailCatalog.setState({ status: "ready", byId: Object.fromEntries(rows.map((p) => [p.id, p])) });
}
