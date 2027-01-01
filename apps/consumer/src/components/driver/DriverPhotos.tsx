import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import { photoLinks, type DriverBucket } from "@/lib/driverApplication";

export interface DriverPhoto { title: string; path: string | null }
type Link = { url: string } | "loading" | "failed";
const FRESH = { cache: "reload" } as const;

/** An admin's look at someone's documents. Each link works for a minute, and is made again to look closer. */
export function DriverPhotos({ photos, bucket }: { photos: readonly DriverPhoto[]; bucket?: DriverBucket }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const [links, setLinks] = useState<Record<string, Link>>({});
  const [open, setOpen] = useState<DriverPhoto | null>(null);
  const paths = photos.flatMap((p) => p.path ?? []);
  const key = paths.join("|");

  const load = useCallback(async (wanted: readonly string[]) => {
    setLinks((now) => ({ ...now, ...Object.fromEntries(wanted.map((p) => [p, "loading" as const])) }));
    const urls = await photoLinks(wanted, bucket);
    setLinks((now) => ({ ...now, ...Object.fromEntries(wanted.map((p, i) => { const url = urls[i]; return [p, url ? { url } : ("failed" as const)]; })) }));
  }, [bucket]);
  useEffect(() => { if (key) void load(key.split("|")); }, [key, load]);

  return (
    <View className="flex-row flex-wrap" style={{ gap: 10 }} testID="driver-photos">
      {photos.map((photo) => {
        const link: Link = photo.path ? links[photo.path] ?? "loading" : "failed";
        const failed = Boolean(photo.path) && link === "failed";
        const look = () => {
          if (!photo.path) return;
          void load([photo.path]);
          if (!failed) setOpen(photo);
        };
        return (
          <Pressable
            key={photo.title}
            onPress={look}
            disabled={!photo.path || link === "loading"}
            accessibilityRole="imagebutton"
            accessibilityLabel={!photo.path ? `${photo.title}, missing` : failed ? `${photo.title} didn't load. Try again` : photo.title}
            accessibilityHint={photo.path && !failed ? "Shows it full screen" : undefined}
            testID={`driver-photo-${photo.title}`}
            style={{ width: large ? "100%" : "48%", flexGrow: 1 }}
          >
            <View className={`rounded-xl overflow-hidden bg-surface-2 border items-center justify-center ${photo.path ? "border-line" : "border-danger"}`} style={{ aspectRatio: 1.5 }}>
              {!photo.path ? <Ionicons name="alert-circle-outline" size={28} color={colors.danger} />
                : typeof link === "object" ? <Image source={{ uri: link.url, ...FRESH }} resizeMode="cover" style={{ width: "100%", height: "100%" }} accessibilityIgnoresInvertColors onError={() => setLinks((now) => ({ ...now, [photo.path!]: "failed" }))} />
                  : failed ? <Ionicons name="refresh" size={28} color={colors.primary} /> : <ActivityIndicator color={colors.primary} />}
            </View>
            <Text variant="footnote" className={`mt-1 ${photo.path && !failed ? "" : "text-danger"}`}>{!photo.path ? `${photo.title}: missing` : failed ? "Didn't load. Tap to try again" : photo.title}</Text>
          </Pressable>
        );
      })}
      <Viewer photo={open} link={open?.path ? links[open.path] ?? "loading" : "loading"} onClose={() => setOpen(null)} onRetry={() => { if (open?.path) void load([open.path]); }} />
    </View>
  );
}

const ON_BLACK = "#FFFFFF";
/** Full screen. Pinch to read the small print. */
function Viewer({ photo, link, onClose, onRetry }: { photo: DriverPhoto | null; link: Link; onClose: () => void; onRetry: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={photo !== null} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: "#000000" }} testID="photo-viewer">
        {typeof link === "object" ? (
          <ScrollView maximumZoomScale={5} minimumZoomScale={1} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
            <Image source={{ uri: link.url, ...FRESH }} resizeMode="contain" accessibilityLabel={photo?.title} style={{ width, height }} />
          </ScrollView>
        ) : (
          <Pressable onPress={onRetry} disabled={link === "loading"} style={{ flex: 1, alignItems: "center", justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={link === "loading" ? "Loading" : "Try again"}>
            {link === "loading" ? <ActivityIndicator color={ON_BLACK} /> : <Text variant="headline" style={{ color: ON_BLACK }}>It didn't load. Tap to try again.</Text>}
          </Pressable>
        )}
        <View className="absolute flex-row items-center" style={{ top: insets.top, left: 0, right: 0, paddingHorizontal: 12, backgroundColor: "rgba(0, 0, 0, 0.6)" }}>
          <Text variant="headline" className="flex-1 ml-2" style={{ color: ON_BLACK }}>{photo?.title ?? ""}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close photo" testID="photo-close" style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={28} color={ON_BLACK} />
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
