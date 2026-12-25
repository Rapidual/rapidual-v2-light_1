import { Linking } from "react-native";
import { Button } from "@rapidual/ui";
import { navigationUrl } from "@/staff/lib/navigation";

/** Opens maps at the pin, or at the street address when the stop has no coordinates. */
export function NavigateButton({
  stop,
  onStart,
}: {
  stop: { lat: number | null; lng: number | null; address: string; coordSource?: string | null };
  onStart?: () => void;
}) {
  return (
    <Button
      title="Navigate"
      variant="secondary"
      className="mb-2"
      onPress={() => {
        onStart?.();
        void Linking.openURL(navigationUrl(stop));
      }}
    />
  );
}
