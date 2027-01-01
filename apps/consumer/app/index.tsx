import { useEffect, useState } from "react";
import { View, ActivityIndicator } from "react-native";
import { useColors } from "@/theme/tokens";

/** Under the launch picture while the app decides where to go. The same color, so nothing flashes between them. */
export default function Index() {
  const colors = useColors();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  return <View className="flex-1 items-center justify-center bg-bg">{slow ? <ActivityIndicator color={colors.ink3} /> : null}</View>;
}
