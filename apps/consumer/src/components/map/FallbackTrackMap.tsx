import { View } from "react-native";
import Svg, { Circle, G, Line, Rect } from "react-native-svg";
import { useColors } from "@/theme/tokens";
import { makeProjector } from "./projection";
import type { TrackMapProps } from "./trackTypes";
import { useGlide } from "./useGlide";

const W = 360;

/** Where Mapbox isn't built in. The same two points, without streets. */
export function FallbackTrackMap({ driver, destination, stale = false, height = 220 }: TrackMapProps) {
  const colors = useColors();
  const at = useGlide(driver, stale);
  // Fit the newest position, not the one on its way there, or the whole drawing would slide.
  const project = makeProjector([...(driver ? [driver] : []), destination], W, height);
  const dest = project(destination), dr = at ? project(at) : null;
  return (
    <View className="rounded-2xl overflow-hidden border border-navy-600/60" style={{ height }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${height}`}>
        <Rect x={0} y={0} width={W} height={height} fill={colors.navy800} />
        <G opacity={0.16} stroke={colors.navy500} strokeWidth={1}>
          {Array.from({ length: 7 }).map((_, i) => (
            <Line key={i} x1={(W / 6) * i} y1={0} x2={(W / 6) * i} y2={height} />
          ))}
        </G>
        <Circle cx={dest.x} cy={dest.y} r={10} fill={colors.ink} stroke={colors.surface} strokeWidth={3} />
        {dr ? (
          <G>
            {stale ? null : <Circle cx={dr.x} cy={dr.y} r={18} fill={colors.primary} opacity={0.2} />}
            <Circle cx={dr.x} cy={dr.y} r={8} fill={stale ? colors.ink3 : colors.primary} stroke={colors.surface} strokeWidth={3} />
          </G>
        ) : null}
      </Svg>
    </View>
  );
}
