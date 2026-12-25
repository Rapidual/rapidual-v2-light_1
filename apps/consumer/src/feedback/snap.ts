import { Platform } from "react-native";

/** A picture of what's on screen, or null. A build without the library, and a browser, just don't have one. */
export async function snapScreen(): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    const { captureScreen } = require("react-native-view-shot") as typeof import("react-native-view-shot");
    return await captureScreen({ format: "jpg", quality: 0.6, result: "tmpfile" });
  } catch {
    return null;
  }
}
