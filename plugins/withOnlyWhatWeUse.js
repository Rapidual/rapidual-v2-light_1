const { withInfoPlist } = require("expo/config-plugins");

/**
 * Takes out what libraries add to every app and Rapidual doesn't use. Apple rejects a background mode with nothing behind
 * it (App Review 2.5.4), and asks about a permission nobody can find. It goes first in the plugin list, so it runs last and
 * sees what the others added.
 * - expo-task-manager turns on "background fetch". Only a driver's location runs in the background here.
 * - expo-dev-client asks to look for a developer's computer on the network. `store` is a build that isn't for a developer.
 */
const withOnlyWhatWeUse = (config, { store = false } = {}) =>
  withInfoPlist(config, (cfg) => {
    cfg.modResults.UIBackgroundModes = ["location"];
    if (store) {
      delete cfg.modResults.NSBonjourServices;
      delete cfg.modResults.NSLocalNetworkUsageDescription;
    }
    return cfg;
  });

module.exports = withOnlyWhatWeUse;
