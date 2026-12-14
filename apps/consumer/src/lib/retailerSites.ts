import { Linking } from "react-native";

/**
 * Live retailers leave the app. The in-app catalog is sample data and is not shown.
 */
export const RETAILER_SITES: Record<string, string> = {
  walmart: "https://www.walmart.com",
  target: "https://www.target.com",
  ulta: "https://www.ulta.com",
  homedepot: "https://www.homedepot.com",
  lowes: "https://www.lowes.com",
  kohls: "https://www.kohls.com",
};

export function retailerSite(id: string): string | null {
  return RETAILER_SITES[id] ?? null;
}

/** Host without scheme, for "Opens walmart.com". */
export function retailerSiteHint(id: string): string | undefined {
  const url = retailerSite(id);
  if (!url) return undefined;
  return `Opens ${url.replace(/^https:\/\/(?:www\.)?/, "")}`;
}

export async function openRetailerSite(id: string): Promise<boolean> {
  const url = retailerSite(id);
  if (!url) return false;
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
