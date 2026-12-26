import * as Haptics from "expo-haptics";

const quiet = (run: () => Promise<void>) => {
  void run().catch(() => undefined);
};

export const tick = () => quiet(() => Haptics.selectionAsync());
export const success = () => quiet(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const failure = () => quiet(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
