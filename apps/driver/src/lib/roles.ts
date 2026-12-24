export interface Roles { driver: boolean; washhq: boolean; admin: boolean }

export type TabName = "manifest" | "earnings" | "washhq" | "dispatch" | "reports" | "account";
export type HomeHref = "/(app)/manifest" | "/(app)/washhq" | "/(app)/dispatch";

/** Which role opens each screen. Admin staff can also run intake. */
const NEEDS: Record<string, (r: Roles) => boolean> = {
  manifest: (r) => r.driver,
  earnings: (r) => r.driver,
  stop: (r) => r.driver,
  stops: (r) => r.driver,
  washhq: (r) => r.washhq || r.admin,
  dispatch: (r) => r.admin,
  reports: (r) => r.admin,
};

export const hasRole = (r: Roles) => r.driver || r.washhq || r.admin;

/** The one screen each job starts on. */
export function homeFor(r: Roles): HomeHref {
  return r.driver ? "/(app)/manifest" : r.washhq ? "/(app)/washhq" : "/(app)/dispatch";
}

/** Tabs in order. A driver never sees dispatch, and WashHQ never sees earnings. */
export function tabsFor(r: Roles): TabName[] {
  const all: TabName[] = ["manifest", "earnings", "washhq", "dispatch", "reports", "account"];
  return all.filter((name) => NEEDS[name]?.(r) ?? true);
}

/** Account, legal, and delete-account are open to anyone signed in. The server checks every write as well. */
export function mayOpen(segments: readonly string[], r: Roles): boolean {
  const screen = segments.find((s) => !s.startsWith("("));
  return screen === undefined || (NEEDS[screen]?.(r) ?? true);
}

export type Gate = "loading" | "offline" | "no_role" | "open";

export function gateFor(s: { ready: boolean; hydrating: boolean; live: boolean; roles: Roles }): Gate {
  if (hasRole(s.roles)) return "open";
  if (!s.ready || s.hydrating) return "loading";
  return s.live ? "no_role" : "offline";
}
