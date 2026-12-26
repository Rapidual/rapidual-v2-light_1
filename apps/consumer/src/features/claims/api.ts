import * as ImagePicker from "expo-image-picker";
import { supabase } from "@/lib/supabase";
import { ownerId } from "@/lib/live";
import type { ClaimType, PhotoEvidence } from "../../../../../packages/growth/src/index.ts";

export interface ClaimPhoto extends PhotoEvidence {
  uri: string;
}

export async function pickClaimPhoto(): Promise<{ uri: string; contentType: "image/jpeg" | "image/png"; byteLength: number } | null> {
  const cam = await ImagePicker.requestCameraPermissionsAsync();
  const result = cam.granted
    ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
    : await (async () => {
        const lib = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!lib.granted) return null;
        return ImagePicker.launchImageLibraryAsync({ quality: 0.6, mediaTypes: ["images"] });
      })();
  if (!result || result.canceled) return null;
  const asset = result.assets[0];
  if (!asset?.uri) return null;
  const bytes = await (await fetch(asset.uri)).arrayBuffer();
  const contentType = asset.mimeType === "image/png" ? "image/png" : "image/jpeg";
  return { uri: asset.uri, contentType, byteLength: bytes.byteLength };
}

export async function uploadClaimPhoto(orderId: string, photo: { uri: string; contentType: "image/jpeg" | "image/png"; byteLength: number }): Promise<ClaimPhoto | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const ext = photo.contentType === "image/png" ? "png" : "jpg";
  const path = `${uid}/${orderId}/claim-${Date.now()}.${ext}`;
  const bytes = await (await fetch(photo.uri)).arrayBuffer();
  const { error } = await supabase.storage.from("claim-photos").upload(path, bytes, { contentType: photo.contentType, upsert: false });
  if (error) return null;
  return {
    uri: photo.uri,
    path,
    contentType: photo.contentType,
    byteLength: bytes.byteLength,
    capturedAt: new Date().toISOString(),
  };
}

export async function submitClaim(input: {
  orderId: string;
  type: ClaimType;
  details: string;
  amountCents?: number;
  photos: PhotoEvidence[];
}): Promise<{ ok: true; claimId: string; status: string } | { ok: false; message: string }> {
  const { data, error } = await supabase.functions.invoke("claims-triage", {
    body: {
      action: "submit",
      orderId: input.orderId,
      type: input.type,
      details: input.details,
      amountCents: input.amountCents,
      photos: input.photos,
    },
  });
  if (error || !data || data.ok !== true) {
    return { ok: false, message: typeof data?.message === "string" ? data.message : "That didn't go through. Try again." };
  }
  return { ok: true, claimId: String(data.claimId), status: String(data.status) };
}
