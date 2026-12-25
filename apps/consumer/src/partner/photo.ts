import * as ImagePicker from "expo-image-picker";
import { randomUUID } from "expo-crypto";
import { cleanPhoto } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { OFFLINE } from "./data";

export type Picked = { uri: string } | { problem: string } | null;

/** A square photo of one product. Null when they changed their mind. */
export async function pickProductPhoto(from: "camera" | "library"): Promise<Picked> {
  try {
    if (from === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return { problem: "Rapidual can't use the camera. Turn it on in Settings, or choose a photo instead." };
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.7, allowsEditing: true, aspect: [1, 1] };
    const result = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const uri = result.canceled ? null : result.assets[0]?.uri;
    return uri ? { uri } : null;
  } catch {
    return { problem: "That photo didn't open. Try another one." };
  }
}

const MOST = 5 * 1024 * 1024;

/** Puts a photo where shoppers can see it. Where it was taken, and on what phone, comes out first. */
export async function uploadProductPhoto(storeId: string, uri: string): Promise<{ url: string } | { problem: string }> {
  let photo;
  try {
    photo = cleanPhoto(new Uint8Array(await (await fetch(uri)).arrayBuffer()));
  } catch {
    return { problem: "That photo didn't open. Try another one." };
  }
  if (!photo) return { problem: "We can't use that kind of photo. Choose a JPEG or PNG." };
  if (photo.bytes.length > MOST) return { problem: "That photo is too big. Choose one under 5 MB." };
  try {
    const path = `${storeId}/${randomUUID().toLowerCase()}.${photo.type === "image/png" ? "png" : "jpg"}`;
    const bucket = supabase.storage.from("product-photos");
    // Its own copy, so nothing outside the clean photo can travel with it.
    const { error } = await bucket.upload(path, photo.bytes.slice().buffer, { contentType: photo.type, upsert: false, cacheControl: "31536000" });
    return error ? { problem: "The photo didn't upload. Try again." } : { url: bucket.getPublicUrl(path).data.publicUrl };
  } catch {
    return { problem: OFFLINE };
  }
}
