/**
 * The build the UI tests drive. Only `e2e/ui/run.mjs` turns this on, with RAPIDUAL_UI_TEST=1.
 *
 * Three native parts have no web version, so they get stand-ins: the map (a plain panel that still draws
 * its pins), Stripe's card sheet (it pays the fake Stripe), and iOS text sizes. Everything else is the app's own code,
 * including the payment code that runs on a phone.
 *
 * On the iPhone simulator only the card sheet is a stand-in, because the real one talks to Stripe and nobody else.
 */
const path = require("path");
const at = (name) => ({ type: "sourceFile", filePath: path.join(__dirname, name) });
const TEXT = /^react-native-web\/dist\/(?:cjs\/)?exports\/(Text|TextInput|useWindowDimensions|PixelRatio)$/;

module.exports = (config) => {
  const prev = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (ctx, name, platform) => {
    const next = (n = name, p = platform) => (prev ?? ctx.resolveRequest)(ctx, n, p);
    if (name === "@stripe/stripe-react-native") return at("stripe.js");
    if (platform !== "web") return next();
    if (name === "@rnmapbox/maps" || name.startsWith("@rnmapbox/maps/")) return at("mapbox.js");
    // The phone's payment code and map, not the web ones.
    if (/(^|\/)lib\/payments$/.test(name) || (name === "./payments" && /\/src\/lib\//.test(ctx.originModulePath))) return next(name, "ios");
    if (/(^|\/)TrackMap$/.test(name)) return next(name, "ios");
    const text = !/[\\/]react-native-web[\\/]/.test(ctx.originModulePath) && !ctx.originModulePath.startsWith(__dirname) && TEXT.exec(name);
    return text ? at(`text-${text[1]}.js`) : next();
  };
  return config;
};
