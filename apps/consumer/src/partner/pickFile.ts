import * as DocumentPicker from "expo-document-picker";
import { Platform } from "react-native";

/** Big enough for 20,000 products. A larger file is almost always the wrong one. */
export const MAX_BYTES = 15_000_000;
export type Picked = { ok: true; name: string; text: string } | { ok: false; message: string | null };

/** Opens the phone's Files, or the browser's. A null message means they changed their mind. */
export async function pickSpreadsheet(): Promise<Picked> {
  try {
    // Phones label a CSV several ways, so anything can be picked and what's inside decides.
    const picked = await DocumentPicker.getDocumentAsync({ type: Platform.OS === "ios" ? ["public.comma-separated-values-text", "public.plain-text", "public.data"] : "*/*", copyToCacheDirectory: true });
    const file = picked.canceled ? null : picked.assets[0];
    if (!file) return { ok: false, message: null };
    if (/\.(xlsx?|numbers)$/i.test(file.name)) return { ok: false, message: "Save it as a CSV first. In Excel or Numbers, that's under Export or Save As." };
    if ((file.size ?? 0) > MAX_BYTES) return { ok: false, message: "That file is too big. Split it into smaller ones." };
    const text = file.file ? await file.file.text() : await (await fetch(file.uri)).text();
    // A spreadsheet or a photo has bytes that never show up in words.
    if (text.slice(0, 2000).includes("\u0000") || text.slice(0, 200).startsWith("PK")) return { ok: false, message: "That isn't a CSV file." };
    return { ok: true, name: file.name, text };
  } catch {
    return { ok: false, message: "That file didn't open. Try again." };
  }
}
