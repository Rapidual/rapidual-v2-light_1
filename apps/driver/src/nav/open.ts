import { Linking, Platform } from "react-native";
import { openNavigation, type NavApp, type NavPlace } from "@rapidual/driver-offline";
import { useNavPref } from "../store/navPref";

export async function handoffNavigation(place: NavPlace, app: NavApp = useNavPref.getState().app) {
  useNavPref.getState().setApp(app);
  return openNavigation(place, app, Platform.OS, {
    canOpen: (url) => Linking.canOpenURL(url),
    open: async (url) => {
      await Linking.openURL(url);
    },
  });
}
