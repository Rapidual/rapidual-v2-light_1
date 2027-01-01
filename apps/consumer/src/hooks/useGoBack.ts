import { useCallback } from "react";
import { useRouter, type Href } from "expo-router";

/**
 * Goes back, or somewhere sensible when there is no screen behind this one. A
 * notification or a link opens a screen on its own, and Back did nothing there.
 */
export function useGoBack(fallback: Href = "/(tabs)"): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (typeof router.canGoBack !== "function" || router.canGoBack()) router.back();
    else router.replace(fallback);
  }, [fallback, router]);
}
