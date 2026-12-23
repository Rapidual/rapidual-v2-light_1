import * as ImagePicker from "expo-image-picker";
import type { OrderStage } from "@rapidual/shared";
import { supabase } from "./supabase";

/** Launch camera (or library if camera denied). Returns a local file uri or null. */
export async function pickCustodyPhoto(): Promise<string | null> {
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

/** Saves a photo to the order's record. True only when both the file and its row are stored. */
export async function uploadCustodyPhoto(orderId: string, stage: OrderStage, uri: string): Promise<boolean> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const bytes = await (await fetch(uri)).arrayBuffer();
    const path = `${user.id}/${orderId}/${stage}-${Date.now()}.jpg`;
    const { error } = await supabase.storage.from("custody-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error) return false;
    const { error: rowError } = await supabase
      .from("custody_photos")
      .insert({ order_id: orderId, stage, storage_path: path, captured_by: "customer" });
    return !rowError;
  } catch {
    return false;
  }
}

/**
 * Stores a photo for a problem report. Null means it was not uploaded, so the
 * caller must not say it was attached. No custody row is written.
 */
export async function uploadReportPhoto(orderId: string, uri: string): Promise<string | null> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const bytes = await (await fetch(uri)).arrayBuffer();
    const path = `${user.id}/${orderId}/report-${Date.now()}.jpg`;
    const { error } = await supabase.storage.from("custody-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    return error ? null : path;
  } catch {
    return null;
  }
}
