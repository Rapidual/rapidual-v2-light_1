const React = require("react");
const { View } = require("react-native");

const inset = { top: 0, right: 0, bottom: 0, left: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function SafeAreaView(props) {
  return React.createElement(View, props);
}
SafeAreaView.displayName = "SafeAreaView";

function SafeAreaProvider({ children }) {
  return children;
}
SafeAreaProvider.displayName = "SafeAreaProvider";

module.exports = {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets: () => inset,
  useSafeAreaFrame: () => frame,
  SafeAreaInsetsContext: React.createContext(inset),
  SafeAreaFrameContext: React.createContext(frame),
  initialWindowMetrics: { insets: inset, frame },
};
