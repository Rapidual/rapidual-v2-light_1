/**
 * Links from outside the app: rapidual.com pages that open here (Universal Links), and rapidual:// ones.
 * Which pages iOS hands to the app is in apps/web/public/.well-known/apple-app-site-association. Keep the two alike.
 */
const OURS = /^https:\/\/(?:www\.)?rapidual\.com(\/[^?#]*)?(?:[?#].*)?$/i;

/** Where one of our web pages opens in the app. Null when it isn't our site, and "/" when the app has nothing for that page. */
export function fromWeb(url: string): string | null {
  const ours = OURS.exec(url);
  if (!ours) return null;
  const [page = "", rest = "", more] = (ours[1] ?? "/").split("/").filter(Boolean);
  if (more !== undefined) return "/";
  // A neighbor's link brings their code.
  if (page === "r" && /^[A-Za-z0-9]{4,12}$/.test(rest)) return `/refer?code=${rest.toUpperCase()}`;
  if (page === "store" && rest) return "/marketplace";
  return "/";
}

/** The screen a link asks for, as a path in the app. */
export function screenOf(link: string): string {
  const own = /^rapidual:\/\/\/?(.*)$/i.exec(link)?.[1];
  return own !== undefined ? `/${own}` : link;
}

let arrived: string | null = null;
/** Remembers a link that opened the app, until someone is signed in to see it. The front door and the sign-in pages aren't worth keeping. */
export function noteLink(link: string): void {
  const screen = screenOf(link), page = screen.split(/[?#]/)[0] ?? "";
  if (!page.startsWith("/") || /^\/*$/.test(page) || /^\/(\(auth\)|\(tabs\)\/?$|welcome|login|signup|reset|look)/.test(page)) return;
  arrived = screen;
}
/** The one that's waiting, once. */
export function takeLink(): string | null {
  const link = arrived;
  arrived = null;
  return link;
}
