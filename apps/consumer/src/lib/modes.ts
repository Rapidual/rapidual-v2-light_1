/**
 * One app, six jobs. Anyone signed in is a customer. The other modes open only
 * when the server says this account has that job. Hiding a mode is a courtesy:
 * the database checks every read and write as well.
 */
export type Mode = "customer" | "driver" | "washhq" | "admin" | "partner" | "building";

/** `partner`: they run a local store. */
export interface Roles { driver: boolean; washhq: boolean; admin: boolean; partner?: boolean; /** They work a building's front desk. */ building?: boolean }

export const NO_ROLES: Roles = { driver: false, washhq: false, admin: false, partner: false, building: false };

/** Drivers, and admins who need to open Drive from the customer bar. */
export const canDrive = (roles: Roles): boolean => roles.driver || roles.admin;

export type ModeHome = "/(tabs)" | "/(drive)/manifest" | "/(washhq)/washhq" | "/(admin)/dispatch" | "/(partner)/store-orders" | "/(building)/desk";

interface ModeInfo {
  mode: Mode;
  /** On the switch. */
  title: string;
  detail: string;
  icon: "bag-handle" | "car" | "qr-code" | "people" | "storefront" | "business";
  home: ModeHome;
  /** The route group that holds the mode's screens. */
  group: string;
  allowed: (roles: Roles) => boolean;
}

export const MODES: readonly ModeInfo[] = [
  { mode: "customer", title: "Customer", detail: "Order laundry and shop", icon: "bag-handle", home: "/(tabs)", group: "(tabs)", allowed: () => true },
  { mode: "driver", title: "Drive", detail: "Your route, scans, and earnings", icon: "car", home: "/(drive)/manifest", group: "(drive)", allowed: canDrive },
  // Admin staff can also run intake.
  { mode: "washhq", title: "WashHQ", detail: "Scan and count bags", icon: "qr-code", home: "/(washhq)/washhq", group: "(washhq)", allowed: (r) => r.washhq || r.admin },
  { mode: "admin", title: "Admin", detail: "Assign stops, approve drivers, read reports", icon: "people", home: "/(admin)/dispatch", group: "(admin)", allowed: (r) => r.admin },
  { mode: "partner", title: "My store", detail: "Orders, products, and hours", icon: "storefront", home: "/(partner)/store-orders", group: "(partner)", allowed: (r) => r.partner === true },
  { mode: "building", title: "My building", detail: "The front desk's list and report", icon: "business", home: "/(building)/desk", group: "(building)", allowed: (r) => r.building === true },
];

const info = (mode: Mode): ModeInfo => MODES.find((m) => m.mode === mode) ?? MODES[0]!;

export const homeOf = (mode: Mode): ModeHome => info(mode).home;
export const mayUse = (mode: Mode, roles: Roles): boolean => info(mode).allowed(roles);
export const modesFor = (roles: Roles): readonly ModeInfo[] => MODES.filter((m) => m.allowed(roles));

/** The mode a screen belongs to. Anything outside a staff group is the customer app. */
export function modeOf(segments: readonly string[]): Mode {
  return MODES.find((m) => m.group === segments[0])?.mode ?? "customer";
}

/** Reopens where they left off, if that job is still theirs. Otherwise the customer app. */
export function launchMode(last: Mode | null, roles: Roles): Mode {
  return last && mayUse(last, roles) ? last : "customer";
}

export type Gate = "loading" | "offline" | "no_role" | "open";

export function gateFor(mode: Mode, s: { ready: boolean; hydrating: boolean; live: boolean; roles: Roles }): Gate {
  if (mayUse(mode, s.roles)) return "open";
  if (!s.ready || s.hydrating) return "loading";
  return s.live ? "no_role" : "offline";
}
