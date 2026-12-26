/**
 * Swiping back starts at the screen's left edge, the way it always has. On iOS 26 it starts anywhere unless told not to, and then
 * "Swipe to confirm" left the stop without finishing it, and dragging a map or a row of stores could leave the page.
 * Every Stack in the app uses this. __tests__/swipe-back.test.ts checks.
 */
export const EDGE_BACK = { fullScreenGestureEnabled: false } as const;
