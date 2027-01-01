import type { ComponentProps } from "react";
import type Ionicons from "@expo/vector-icons/Ionicons";

type Look = { icon: ComponentProps<typeof Ionicons>["name"]; /** On light, then on dark. */ tint: readonly [string, string] };

/** What stands in for a store's picture: its kind, in its own color. Never a logo. */
const LOOKS: Record<string, Look> = {
  gifts: { icon: "gift", tint: ["#B4235A", "#F48FB1"] },
  kids: { icon: "balloon", tint: ["#B45309", "#FBBF6B"] },
  party: { icon: "sparkles", tint: ["#7C3AED", "#C4A6FF"] },
  flowers: { icon: "flower", tint: ["#BE185D", "#F9A8D4"] },
  books: { icon: "book", tint: ["#1D4ED8", "#93B8FF"] },
  home: { icon: "home", tint: ["#0F766E", "#5ED0C4"] },
  beauty: { icon: "color-palette", tint: ["#A21CAF", "#E9A2F2"] },
  clothing: { icon: "shirt", tint: ["#4338CA", "#A9AEFF"] },
  pets: { icon: "paw", tint: ["#92400E", "#F0B37E"] },
  sports: { icon: "basketball", tint: ["#C2410C", "#FDA36B"] },
  grocery: { icon: "basket", tint: ["#15803D", "#7ED9A0"] },
  other: { icon: "storefront", tint: ["#1B365D", "#8FB3E8"] },
};
export const lookOf = (kind: string | undefined): Look => LOOKS[kind ?? "other"] ?? LOOKS.other!;

export const CATEGORY: Record<string, string> = {
  gifts: "Gifts", kids: "Kids", party: "Party", flowers: "Flowers", books: "Books", home: "Home", beauty: "Beauty",
  clothing: "Clothing", pets: "Pets", sports: "Sports", grocery: "Grocery", other: "More",
};
