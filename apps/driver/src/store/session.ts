import { create } from "zustand";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../supabase";

interface SessionState {
  session: Session | null;
  ready: boolean;
  setSession: (session: Session | null) => void;
  bootstrap: () => Promise<void>;
}

export const useSession = create<SessionState>((set) => ({
  session: null,
  ready: false,
  setSession: (session) => set({ session }),
  bootstrap: async () => {
    const { data } = await supabase.auth.getSession();
    set({ session: data.session, ready: true });
    supabase.auth.onAuthStateChange((_event, session) => set({ session, ready: true }));
  },
}));
