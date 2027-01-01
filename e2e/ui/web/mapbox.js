/** A stand-in for the map: a plain panel. It loads, and shows whatever the app puts on top of it. Nothing leaves this machine. */
const React = require("react");
const { View } = require("react-native");
function MapView({ style, children, onDidFinishLoadingMap }) {
  React.useEffect(() => { onDidFinishLoadingMap?.(); }, []); // Once, like the real one.
  return React.createElement(View, { style: [{ flex: 1, backgroundColor: "#DDE5EC" }, style], testID: "test-map" }, children);
}
const Nothing = () => null;
const Pin = ({ children }) => React.createElement(View, { style: { position: "absolute", left: "50%", top: "40%" } }, children);
const Camera = React.forwardRef((_props, ref) => { React.useImperativeHandle(ref, () => ({ setCamera() {}, fitBounds() {}, flyTo() {}, moveTo() {} })); return null; });
const maps = { setAccessToken() {}, setTelemetryEnabled() {}, StyleURL: {}, UserTrackingMode: {}, MapView, Camera, MarkerView: Pin, PointAnnotation: Pin, ShapeSource: Nothing, LineLayer: Nothing, CircleLayer: Nothing, SymbolLayer: Nothing, Images: Nothing, LocationPuck: Nothing, UserLocation: Nothing };
module.exports = { __esModule: true, default: maps, ...maps };
