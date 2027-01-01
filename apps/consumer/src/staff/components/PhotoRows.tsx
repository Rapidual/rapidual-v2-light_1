import Ionicons from "@expo/vector-icons/Ionicons";
import { ListGroup, ListRow, useTheme } from "@rapidual/ui";
import { pickCustodyPhoto } from "@/lib/photos";

/** Photos to send. Tap one to take it out. */
export function PhotoRows({ uris, max, add, onChange, disabled }: { uris: readonly string[]; max: number; add: string; onChange: (uris: string[]) => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <ListGroup>
      {uris.map((u, i) => <ListRow key={u} testID={`photo-${i}`} title={`Photo ${i + 1}`} detail="Added. Tap to take it out." icon={<Ionicons name="checkmark-circle" size={24} color={colors.primary} />} onPress={disabled ? undefined : () => onChange(uris.filter((x) => x !== u))} />)}
      {uris.length < max ? <ListRow testID="photo-add" title={uris.length === 0 ? add : "Add another photo"} detail={`Up to ${max}`} icon={<Ionicons name="camera-outline" size={24} color={colors.ink2} />} onPress={disabled ? undefined : () => { void pickCustodyPhoto().then((u) => { if (u) onChange([...uris, u]); }); }} /> : null}
    </ListGroup>
  );
}
