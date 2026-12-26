import { useEffect } from "react";
import { create } from "zustand";
import { supabase } from "@/lib/supabase";

const useFlag = create<{ enabled: boolean }>(() => ({ enabled: false }));

/** Off until the server says on. A missing function is off. */
export async function refreshGrowthFlag(): Promise<boolean> {
  try {
    const { data, error, status } = await supabase.rpc("growth_referrals_claims");
    if (error && status !== 404) return useFlag.getState().enabled;
    const enabled = !error && data === true;
    useFlag.setState({ enabled });
    return enabled;
  } catch {
    return useFlag.getState().enabled;
  }
}

export function useGrowthFlag(): boolean {
  useEffect(() => { void refreshGrowthFlag(); }, []);
  return useFlag((s) => s.enabled);
}

export const forgetGrowthFlag = () => useFlag.setState({ enabled: false });
