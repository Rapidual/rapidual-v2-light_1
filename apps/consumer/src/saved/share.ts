import { Platform, Share, type View } from "react-native";
import type { RefObject } from "react";

/** Opens the phone's share sheet with a picture of what's in `view`: save it, print it, or send it. False when it couldn't. */
export async function shareView(view: RefObject<View | null>, title: string): Promise<boolean> {
  try {
    if (Platform.OS === "web") { window.print(); return true; }
    const { captureRef } = require("react-native-view-shot") as typeof import("react-native-view-shot");
    const file = await captureRef(view, { format: "png", result: "tmpfile", fileName: title.replace(/[^\w-]+/g, "-") });
    await Share.share({ url: file.startsWith("/") ? `file://${file}` : file, title });
    return true;
  } catch {
    return false;
  }
}
