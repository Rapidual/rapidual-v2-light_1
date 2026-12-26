import { Platform } from "react-native";

/** A picture of what's on screen, or null. A build without the library, and a browser, just don't have one. */
export async function snapScreen(): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    const { captureScreen } = require("react-native-view-shot") as typeof import("react-native-view-shot");
    const file = await captureScreen({ format: "jpg", quality: 0.6, result: "tmpfile" });
    // An iPhone gives a bare path. The picture shows with one, and sending it quietly fails.
    return file.startsWith("/") ? `file://${file}` : file;
  } catch {
    return null;
  }
}
