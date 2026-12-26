import { useEffect, useState } from "react";
import type { SyncStatus } from "@rapidual/driver-offline";
import { engine } from "./runtime";

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>(() => engine.status());
  useEffect(() => engine.subscribe(setStatus), []);
  return status;
}
