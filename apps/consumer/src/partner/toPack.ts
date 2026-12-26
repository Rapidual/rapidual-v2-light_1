import { create } from "zustand";

/** Orders waiting on this store, for the number on the Orders tab. */
export const useToPack = create<{ count: number }>(() => ({ count: 0 }));
