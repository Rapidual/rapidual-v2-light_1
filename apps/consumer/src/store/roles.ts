import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { withTimeout } from "@rapidual/utils";
import { fetchMyBuildings } from "@/building/data";
import { supabase } from "@/lib/supabase";
import { NO_ROLES, type Mode, type Roles } from "@/lib/modes";

interface Saved { userId: string; roles: Roles; mode: Mode }

interface RolesState {
  /** The server's answer, or the last one it gave this account on this phone. */
  roles: Roles;
  userId: string | null;
  /** True until the first answer for someone new to this phone. Until then, "not a store" only means nobody has said. */
  asking: boolean;
  lastMode: Mode | null;
  /** True once the phone's copy has been read, so launch knows where to go. */
  restored: boolean;
  /** Reads the phone's copy. The root layout calls this as the app starts, before anyone is known to be signed in. */
  restore: () => Promise<void>;
  /** Asks the server. Keeps what is known when there is no signal. */
  refresh: (userId: string) => Promise<void>;
  remember: (mode: Mode) => void;
  reset: () => void;
}

const KEY = "rapidual.roles";
const empty = { asking: false, roles: NO_ROLES, userId: null as string | null, lastMode: null as Mode | null };

async function save(state: RolesState): Promise<void> {
  if (!state.userId) return;
  const saved: Saved = { userId: state.userId, roles: state.roles, mode: state.lastMode ?? "customer" };
  await AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => undefined);
}

export const useRoles = create<RolesState>((set, get) => ({
  ...empty,
  restored: false,

  restore: async () => {
    let saved: Partial<Saved> | null = null;
    try {
      // Launch waits for this. A phone that never answers can't be allowed to hold the launch picture up.
      const raw = await withTimeout(AsyncStorage.getItem(KEY), 2000);
      saved = raw ? (JSON.parse(raw) as Partial<Saved>) : null;
    } catch {
      saved = null;
    }
    // The server may have answered first. Its answer wins.
    if (get().userId || !saved?.userId || !saved.roles) set({ restored: true });
    else set({ userId: saved.userId, roles: saved.roles, lastMode: saved.mode ?? null, restored: true });
  },

  refresh: async (userId) => {
    // Another account's jobs never carry over.
    if (get().userId !== userId) set({ ...empty, userId, asking: true });
    try {
      const [{ data, error }, store, desk] = await Promise.all([
        supabase.from("profiles").select("is_driver, is_washhq, is_admin").eq("id", userId).maybeSingle(),
        supabase.from("partner_members").select("partner_id").eq("user_id", userId).maybeSingle(),
        fetchMyBuildings(),
      ]);
      if (error || !data) return;
      // If only that second question failed, what was known about their store stands.
      const partner = store.error ? get().roles.partner === true : Boolean(store.data);
      set({ userId, asking: false, roles: { driver: data.is_driver === true, washhq: data.is_washhq === true, admin: data.is_admin === true, partner, building: desk === null ? get().roles.building === true : desk !== "old" && desk.length > 0 } });
      await save(get());
    } catch {
      // Out of signal. The last answer stands, and the server still checks every request.
    } finally {
      if (get().userId === userId) set({ asking: false });
    }
  },

  remember: (mode) => {
    if (get().lastMode === mode) return;
    set({ lastMode: mode });
    void save(get());
  },

  reset: () => {
    set(empty);
    void AsyncStorage.removeItem(KEY).catch(() => undefined);
  },
}));
