import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { fetchMyApplication, type DriverApplication } from "@/lib/driverApplication";

/** The signed-in person's driver application. Reads again whenever its screen comes to the front. */
export function useDriverApplication() {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [application, setApplication] = useState<DriverApplication | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const read = await fetchMyApplication();
    if (read.ok) {
      setApplication(read.application);
      setOpen(read.open);
    }
    setStatus((now) => (read.ok ? "ready" : now === "ready" ? now : "error"));
    return read.ok ? read.application : null;
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const retry = useCallback(() => {
    setStatus("loading");
    void load();
  }, [load]);

  return { status, application, open, load, retry };
}
