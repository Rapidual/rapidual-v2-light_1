import type { ComponentType } from "react";
import { Redirect } from "expo-router";

// The check is on the outside so the real app's bundle never includes the page.
const Gallery: ComponentType | null = __DEV__ ? (require("@/dev/Gallery") as { default: ComponentType }).default : null;

export default function GalleryRoute() {
  return Gallery ? <Gallery /> : <Redirect href="/(tabs)" />;
}
