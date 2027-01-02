import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";

export const NO_CAMERA = "Rapidual can't use the camera or your photos. Turn one on in Settings, or go on without a photo.";
/** Nothing came back because the phone won't let us, not because they changed their mind. */
export async function cameraBlocked(): Promise<boolean> {
  const [camera, library] = await Promise.all([ImagePicker.getCameraPermissionsAsync(), ImagePicker.getMediaLibraryPermissionsAsync()]);
  return !camera.granted && !library.granted;
}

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

/** A photo waiting to send, by name. The folder it's in can move when the app updates, so the whole address is never kept. */
const KEPT = "proof:";
const kept = (ref: string) => new File(Paths.document, "proof", ref.slice(KEPT.length));

/**
 * Copies a photo out of the camera's temporary folder, which the phone empties when it needs room.
 * If the copy can't be made, the temporary one is still better than none.
 */
export async function keepPhoto(uri: string): Promise<string> {
  try {
    const folder = new Directory(Paths.document, "proof");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    await new File(uri).copy(new File(folder, name));
    return `${KEPT}${name}`;
  } catch {
    return uri;
  }
}

/** Where to read it from now. */
export function photoAt(ref: string): string {
  if (!ref.startsWith(KEPT)) return ref;
  try { return kept(ref).uri; } catch { return ref; }
}

/** It's on the server, or it never will be. The phone doesn't need its copy. */
export function dropPhoto(ref: string): void {
  if (!ref.startsWith(KEPT)) return;
  try { const file = kept(ref); if (file.exists) file.delete(); } catch { /* It takes up a little room, and nothing else. */ }
}
