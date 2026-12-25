import { useEffect } from "react";
import { create } from "zustand";
import { consoleOn } from "@/admin/data";

const useOn = create<{ on: boolean }>(() => ({ on: false }));

/** Whether the admin console is switched on. Off until the server says so. */
export function useConsole(): boolean {
  useEffect(() => { void consoleOn().then((on) => { if (useOn.getState().on !== on) useOn.setState({ on }); }); }, []);
  return useOn((s) => s.on);
}
