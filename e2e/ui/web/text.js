/** Text that grows the way iOS grows it. Open the app with ?fs=3.571 for the largest accessibility size. */
const React = require("react");
const d = (m) => m.default ?? m;
const web = {
  Text: d(require("react-native-web/dist/exports/Text")), TextInput: d(require("react-native-web/dist/exports/TextInput")),
  useWindowDimensions: d(require("react-native-web/dist/exports/useWindowDimensions")), PixelRatio: d(require("react-native-web/dist/exports/PixelRatio")),
  StyleSheet: d(require("react-native-web/dist/exports/StyleSheet")),
};
let scale = 1;
try {
  const asked = new URLSearchParams(location.search).get("fs");
  if (asked) sessionStorage.setItem("fs", asked);
  scale = Number(sessionStorage.getItem("fs")) || 1;
} catch { /* No browser storage: normal size. */ }

const grows = (Base, name) => {
  if (scale === 1) return Base;
  const Grown = React.forwardRef((props, ref) => {
    const el = React.useRef(null);
    const by = props.allowFontScaling === false ? 1 : Math.min(scale, props.maxFontSizeMultiplier || scale);
    React.useLayoutEffect(() => {
      const e = el.current;
      if (!e?.style) return;
      const own = web.StyleSheet.flatten(props.style) || {};
      const sign = `${e.className}|${JSON.stringify(own)}`;
      if (e.__sign !== sign) {
        e.style.removeProperty("font-size"); e.style.removeProperty("line-height");
        const css = getComputedStyle(e);
        // Text inside text takes its parent's size, which has grown already.
        e.__nested = Boolean(e.parentElement?.__size) && !own.fontSize;
        e.__size = own.fontSize || parseFloat(css.fontSize);
        e.__line = own.lineHeight || (css.lineHeight === "normal" ? 0 : parseFloat(css.lineHeight));
        e.__sign = sign;
      }
      if (e.__nested) return;
      e.style.setProperty("font-size", `${e.__size * by}px`, "important");
      if (e.__line) e.style.setProperty("line-height", `${e.__line * by}px`, "important");
    });
    return React.createElement(Base, { ...props, ref: (r) => { el.current = r; if (typeof ref === "function") ref(r); else if (ref) ref.current = r; } });
  });
  Grown.displayName = name;
  return Grown;
};
module.exports = {
  Text: grows(web.Text, "Text"), TextInput: grows(web.TextInput, "TextInput"),
  useWindowDimensions: () => ({ ...web.useWindowDimensions(), fontScale: scale }),
  PixelRatio: Object.assign(Object.create(web.PixelRatio), { get: () => web.PixelRatio.get(), getFontScale: () => scale }),
};
