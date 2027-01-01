import { Platform, Share } from "react-native";
import { supabase } from "@/lib/supabase";
import { OFFLINE } from "./data";

type Row = Record<string, unknown>;
export interface Export { money: "real" | "test"; orders: Row[]; routes: Row[]; everything: Row }
export type Kind = "orders" | "routes" | "all";
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

export const readExport = (d: unknown): Export | null => (isRow(d) && Array.isArray(d.orders) && Array.isArray(d.routes) ? { money: d.money === "real" ? "real" : "test", orders: d.orders.filter(isRow), routes: d.routes.filter(isRow), everything: d } : null);

/** Money in dollars, blanks for what wasn't measured, and nothing a spreadsheet would run as a formula. */
export function toCsv(rows: readonly Row[]): string {
  const keys = Object.keys(rows[0] ?? {});
  const cell = (key: string, v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return key.endsWith("_cents") ? (v / 100).toFixed(2) : String(v);
    const said = typeof v === "boolean" ? (v ? "yes" : "no") : String(v), safe = /^[=+\-@\t\r]/.test(said) ? `'${said}` : said;
    return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [keys.map((k) => k.replace(/_cents$/, "_usd")).join(","), ...rows.map((r) => keys.map((k) => cell(k, r[k])).join(","))].join("\r\n") + "\r\n";
}
/** The name says which money it was, so a file of test orders is never taken for sales. */
export const fileName = (kind: Kind, money: string, from: string, to: string): string => `same-day-${kind === "all" ? "everything" : kind}-${money}-${from}-to-${to}.${kind === "all" ? "json" : "csv"}`;

export async function hand(name: string, body: string): Promise<void> {
  if (Platform.OS === "web") {
    const link = document.createElement("a"), url = URL.createObjectURL(new Blob([body], { type: name.endsWith("csv") ? "text/csv" : "application/json" }));
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  const { File, Paths } = require("expo-file-system") as typeof import("expo-file-system");
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(body);
  await Share.share({ url: file.uri });
}
/** Null when the file was handed over. Otherwise, what to say. */
export async function exportSameDay(kind: Kind, from: string, to: string): Promise<string | null> {
  let found: Export | null;
  try {
    const { data, error, status } = await supabase.rpc("same_day_export", { p_from: from, p_to: to });
    if (error) return status === 404 ? "The server doesn't have this yet. Apply migration 0123." : "The numbers didn't load. Try again.";
    found = readExport(data);
  } catch {
    return OFFLINE;
  }
  if (!found) return "The numbers didn't load. Try again.";
  if (kind === "orders" && found.orders.length === 0) return "No order has been delivered and charged in these days.";
  if (kind === "routes" && found.routes.length === 0) return "No route has been measured in these days. Routes count once WashHQ's real address is set.";
  try {
    await hand(fileName(kind, found.money, from, to), kind === "all" ? `${JSON.stringify(found.everything, null, 2)}\n` : toCsv(found[kind]));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}
