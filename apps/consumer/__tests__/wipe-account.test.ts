import { clearLocalAccountData } from "@/lib/wipeAccount";
import { supabase } from "@/lib/supabase";

const mockAsk = jest.fn(() => new Promise(() => undefined));
jest.mock("expo-notifications", () => ({ getExpoPushTokenAsync: () => mockAsk(), unregisterForNotificationsAsync: () => new Promise(() => undefined) }));

it("finishes even when Apple never answers, and signs out on this phone alone", async () => {
  const out = jest.spyOn(supabase.auth, "signOut").mockRejectedValue(new Error("User not found"));
  await clearLocalAccountData();
  expect(mockAsk).not.toHaveBeenCalled();
  expect(out).toHaveBeenCalledWith({ scope: "local" });
});
