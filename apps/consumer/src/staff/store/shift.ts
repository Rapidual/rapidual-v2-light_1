import { create } from "zustand";
import { endShift, readShift, startShift } from "@/staff/data/shifts";
import { useSession } from "@/store/session";
import { readSavedShift, saveShift } from "@/staff/lib/savedRoute";
import { startBackgroundLocation, stopBackgroundLocation } from "@/staff/lib/location";

export const NEED_LOCATION = "Turn on location for Rapidual to go online. Customers see when you're close.";

interface ShiftState {
  /** "unknown" until the server answers. The switch never guesses. */
  status: "unknown" | "offline" | "online";
  startedAt: string | null;
  busy: boolean;
  error: string | null;
  load: (driverId: string, routeIds: readonly string[]) => Promise<void>;
  goOnline: (routeIds: readonly string[]) => Promise<void>;
  goOffline: () => Promise<boolean>;
  reset: () => void;
}

const start = { status: "unknown" as const, startedAt: null, busy: false, error: null };

export const useShift = create<ShiftState>((set, get) => ({
  ...start,

  load: async (driverId, routeIds) => {
    const read = await readShift(driverId);
    if (get().busy) return;
    if (!read.ok) {
      // Reopened with no signal in the middle of a shift. It's still open as far as anyone knows.
      const open = get().status === "unknown" ? await readSavedShift(driverId) : null;
      if (open) await startBackgroundLocation(routeIds);
      set(open ? { status: "online", startedAt: open, error: null } : { error: read.message });
      return;
    }
    void saveShift(driverId, read.startedAt);
    if (!read.startedAt) {
      await stopBackgroundLocation();
      set({ status: "offline", startedAt: null, error: null });
      return;
    }
    // The app was closed during a shift. Pick location back up.
    const sharing = await startBackgroundLocation(routeIds);
    set({ status: "online", startedAt: read.startedAt, error: sharing ? null : NEED_LOCATION });
  },

  goOnline: async (routeIds) => {
    if (get().busy) return;
    set({ busy: true, error: null });
    // Location first. An online driver nobody can see is worse than an offline one.
    if (!(await startBackgroundLocation(routeIds))) {
      set({ busy: false, error: NEED_LOCATION });
      return;
    }
    const shift = await startShift();
    if (!shift.ok) {
      await stopBackgroundLocation();
      set({ busy: false, error: `You're not online yet. ${shift.message}` });
      return;
    }
    const me = useSession.getState().user?.id;
    if (me) void saveShift(me, shift.startedAt);
    set({ busy: false, status: "online", startedAt: shift.startedAt });
  },

  goOffline: async () => {
    if (get().busy) return false;
    set({ busy: true, error: null });
    // Stop sharing at once, whatever the server says.
    await stopBackgroundLocation();
    const failed = await endShift();
    if (failed) {
      set({ busy: false, error: `Location is off, but dispatch still shows you online. ${failed}` });
      return false;
    }
    void saveShift("", null);
    set({ ...start, status: "offline" });
    return true;
  },

  reset: () => set(start),
}));
