import * as ImagePicker from "expo-image-picker";
import type { OrderStage } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";

export async function capturePhoto(): Promise<string | null> {
  const cam = await ImagePicker.requestCameraPermissionsAsync();
  let result: ImagePicker.ImagePickerResult;
  if (cam.granted) {
    result = await ImagePicker.launchCameraAsync({ quality: 0.6 });
  } else {
    const lib = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!lib.granted) return null;
    result = await ImagePicker.launchImageLibraryAsync({ quality: 0.6, mediaTypes: ["images"] });
  }
  if (result.canceled) return null;
  return result.assets[0]?.uri ?? null;
}

async function putPhoto(folder: string, name: string, uri: string): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const bytes = await (await fetch(uri)).arrayBuffer();
  const path = `${user.id}/${folder}/${name}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from("custody-photos").upload(path, bytes, { contentType: "image/jpeg" });
  return error ? null : path;
}

/** Saves a photo to a laundry order's record. The path, or null when it was not saved. */
export async function uploadCustody(orderId: string, stage: OrderStage, uri: string): Promise<string | null> {
  try {
    const path = await putPhoto(orderId, stage, uri);
    if (!path) return null;
    const { error } = await supabase
      .from("custody_photos")
      .insert({ order_id: orderId, stage, storage_path: path, captured_by: "driver" });
    return error ? null : path;
  } catch {
    return null;
  }
}

/** Proof for a retail stop, which has no laundry record. The path, or null when it was not saved. */
export async function uploadProof(stopId: string, uri: string): Promise<string | null> {
  try {
    return await putPhoto(stopId, "proof", uri);
  } catch {
    return null;
  }
}
