import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { preferredNavApp, type NavApp } from "@rapidual/driver-offline";

interface NavPrefState {
  app: NavApp;
  setApp: (app: NavApp) => void;
}

export const useNavPref = create<NavPrefState>()(
  persist(
    (set) => ({
      app: preferredNavApp(null, Platform.OS),
      setApp: (app) => set({ app }),
    }),
    { name: "rapidual.driver.nav-app", storage: createJSONStorage(() => AsyncStorage) },
  ),
);
