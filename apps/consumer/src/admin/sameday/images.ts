import * as DocumentPicker from "expo-document-picker";
import { randomUUID } from "expo-crypto";
import { cleanPhoto } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { pickProductPhoto } from "@/partner/photo";
import { OFFLINE } from "./data";

export interface PickedImage { name: string; uri: string }
/** From Files. Several at once for a retailer's photos. Null when they changed their mind. */
export async function pickImages(several: boolean): Promise<PickedImage[] | null> {
  try {
    const picked = await DocumentPicker.getDocumentAsync({ type: ["image/png", "image/jpeg"], copyToCacheDirectory: true, multiple: several });
    return picked.canceled ? null : picked.assets.map((a) => ({ name: a.name, uri: a.uri }));
  } catch {
    return null;
  }
}
/** One photo from the camera, squared up. Your own photo of an item is the simplest one to have the right to. */
export async function takePhoto(): Promise<{ uri: string } | { problem: string } | null> {
  return pickProductPhoto("camera");
}
/** "target.png", "Target logo.png", or "best-buy.jpg" names its own retailer. Null when it doesn't. */
export function chainOf(file: string, chains: readonly { id: string; name: string }[]): string | null {
  const flat = (s: string) => s.toLowerCase().replace(/\.(png|jpe?g)$/, "").replace(/logo|the |[^a-z]/g, "");
  const name = flat(file);
  return name ? chains.find((c) => flat(c.id) === name || flat(c.name) === name || (flat(c.id).length > 2 && name.startsWith(flat(c.id))))?.id ?? null : null;
}
const MOST = 5 * 1024 * 1024;
/** Puts one picture in our own storage. A new one gets a new name, so no phone keeps showing the old one. */
async function upload(bucket: "retail-assets" | "retail-receipts", start: string, uri: string): Promise<{ path: string } | { problem: string }> {
  let photo;
  try {
    photo = cleanPhoto(new Uint8Array(await (await fetch(uri)).arrayBuffer()));
  } catch {
    return { problem: "That picture didn't open. Try another one." };
  }
  if (!photo) return { problem: "Use a PNG or JPEG." };
  if (photo.bytes.length > MOST) return { problem: "That picture is too big. Use one under 5 MB." };
  try {
    const path = `${start}${randomUUID().toLowerCase()}.${photo.type === "image/png" ? "png" : "jpg"}`;
    const { error } = await supabase.storage.from(bucket).upload(path, photo.bytes.slice().buffer, { contentType: photo.type, upsert: false, cacheControl: "31536000" });
    return error ? { problem: "The picture didn't upload. Try again." } : { path };
  } catch {
    return { problem: OFFLINE };
  }
}
export const uploadLogo = (chain: string, uri: string) => upload("retail-assets", `logos/${chain}-`, uri);
export const uploadItemPhoto = (chain: string, uri: string) => upload("retail-assets", `items/${chain}/`, uri);
export const uploadReceipt = (order: string, uri: string) => upload("retail-receipts", `${order}/`, uri);
/** "A1.png" goes with SKU A1, or with whatever file name the list gave. */
export const matches = (file: string, sku: string, named: string | null): boolean => {
  const plain = (s: string) => s.toLowerCase().replace(/\.(png|jpe?g)$/, "").trim();
  return plain(file) === plain(sku) || (named !== null && plain(file) === plain(named));
};
