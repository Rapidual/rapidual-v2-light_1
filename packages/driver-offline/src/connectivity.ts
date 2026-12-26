import type { Connectivity } from "./types";

export type ConnectivityListener = (state: Connectivity) => void;

/** Tracks online/offline edges so the sync engine can flush the moment signal returns. */
export class ConnectivityMonitor {
  private state: Connectivity;
  private readonly listeners = new Set<ConnectivityListener>();

  constructor(initial: Connectivity = "online") {
    this.state = initial;
  }

  current(): Connectivity {
    return this.state;
  }

  subscribe(listener: ConnectivityListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  set(next: Connectivity): void {
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }
}
