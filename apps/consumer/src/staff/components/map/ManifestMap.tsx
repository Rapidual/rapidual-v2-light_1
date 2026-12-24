import Constants, { ExecutionEnvironment } from "expo-constants";
import type { ComponentType } from "react";
import { env } from "@/lib/env";
import { FallbackManifestMap } from "./FallbackManifestMap";
import type { ManifestMapProps } from "./types";

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let NativeMap: ComponentType<ManifestMapProps> | null = null;
// Without a token Mapbox draws an empty box, so the drawn map is used instead.
if (!isExpoGo && env.mapboxToken) {
  try {
    NativeMap = require("./MapboxManifestMap").MapboxManifestMap as ComponentType<ManifestMapProps>;
  } catch {
    NativeMap = null;
  }
}

export function ManifestMap(props: ManifestMapProps) {
  const Map = NativeMap ?? FallbackManifestMap;
  return <Map {...props} />;
}
