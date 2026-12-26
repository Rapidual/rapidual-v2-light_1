export type NavApp = "apple" | "google" | "waze";

export interface NavPlace {
  lat: number | null;
  lng: number | null;
  address: string;
  coordSource?: string | null;
}

export const NAV_APP_NAME: Record<NavApp, string> = {
  apple: "Apple Maps",
  google: "Google Maps",
  waze: "Waze",
};

export function navAppsFor(platform: string): NavApp[] {
  if (platform === "android") return ["google", "waze"];
  if (platform === "ios") return ["apple", "google", "waze"];
  return ["google", "apple", "waze"];
}

export function hasNavCoords(place: NavPlace): boolean {
  if (place.coordSource === "legacy_default") return false;
  return typeof place.lat === "number" && typeof place.lng === "number" && Number.isFinite(place.lat) && Number.isFinite(place.lng);
}

function destination(place: NavPlace): { query: string; pair: string | null } {
  if (hasNavCoords(place)) {
    const pair = `${place.lat},${place.lng}`;
    return { query: pair, pair };
  }
  return { query: encodeURIComponent(place.address), pair: null };
}

/** Native scheme first, then the https link that opens the app or a web fallback. */
export function navigationUrls(place: NavPlace, app: NavApp): string[] {
  const dest = destination(place);
  if (app === "apple") {
    return [`maps://?daddr=${dest.query}&dirflg=d`, `https://maps.apple.com/?daddr=${dest.query}&dirflg=d`];
  }
  if (app === "waze") {
    if (dest.pair) return [`waze://?ll=${dest.pair}&navigate=yes`, `https://waze.com/ul?ll=${dest.pair}&navigate=yes`];
    const q = encodeURIComponent(place.address);
    return [`waze://?q=${q}&navigate=yes`, `https://waze.com/ul?q=${q}&navigate=yes`];
  }
  return [
    `comgooglemaps://?daddr=${dest.query}&directionsmode=driving`,
    `https://www.google.com/maps/dir/?api=1&destination=${dest.query}&travelmode=driving`,
  ];
}

export function preferredNavApp(saved: string | null | undefined, platform: string): NavApp {
  const allowed = navAppsFor(platform);
  if (saved === "apple" || saved === "google" || saved === "waze") {
    if (allowed.includes(saved)) return saved;
  }
  return allowed[0]!;
}

export interface NavOpener {
  canOpen(url: string): Promise<boolean>;
  open(url: string): Promise<void>;
}

/**
 * Opens the preferred app when it is installed. Otherwise walks the remaining
 * apps, then the https fallback that always works.
 */
export async function openNavigation(
  place: NavPlace,
  preferred: NavApp,
  platform: string,
  opener: NavOpener,
): Promise<{ app: NavApp; url: string; fallback: boolean }> {
  const order = [preferred, ...navAppsFor(platform).filter((app) => app !== preferred)];
  for (const app of order) {
    const urls = navigationUrls(place, app);
    const native = urls[0]!;
    const web = urls[urls.length - 1]!;
    if (await opener.canOpen(native).catch(() => false)) {
      await opener.open(native);
      return { app, url: native, fallback: app !== preferred };
    }
    if (app === preferred) {
      // Preferred app missing: try the others before using a browser page.
      continue;
    }
    void web;
  }
  const fallbackApp = preferred === "apple" && platform === "android" ? "google" : preferred;
  const web = navigationUrls(place, fallbackApp).at(-1)!;
  await opener.open(web);
  return { app: fallbackApp, url: web, fallback: true };
}
