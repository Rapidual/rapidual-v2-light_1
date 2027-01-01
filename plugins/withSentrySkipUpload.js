const { withAppBuildGradle, withXcodeProject } = require("expo/config-plugins");

/**
 * @sentry/react-native 7.11 (the Expo SDK 56 pin) fails a Release build when
 * source map upload runs without SENTRY_AUTH_TOKEN. This plugin teaches the
 * native build to skip that upload unless the token is present at build time.
 * Applied around the Expo config so Sentry's mods run first and this one patches them.
 */
const IOS_GUARD = `if [ -z "$SENTRY_AUTH_TOKEN" ]; then
  export SENTRY_DISABLE_AUTO_UPLOAD=true
fi
`;

const GRADLE_MARK = "rapidual-sentry-skip-upload";
const GRADLE_SNIPPET = `
// ${GRADLE_MARK}: upload source maps only when SENTRY_AUTH_TOKEN is set.
project.ext.shouldSentryAutoUploadGeneral = {
    def token = System.getenv("SENTRY_AUTH_TOKEN")
    return token != null && !token.trim().isEmpty()
}
`;

function patchShellScript(shellScript) {
  let decoded = shellScript;
  let encoded = false;
  try {
    const parsed = JSON.parse(shellScript);
    if (typeof parsed === "string") {
      decoded = parsed;
      encoded = true;
    }
  } catch {
    encoded = false;
  }
  if (!decoded.includes("sentry") || decoded.includes("SENTRY_AUTH_TOKEN")) return shellScript;
  const patched = IOS_GUARD + decoded;
  return encoded ? JSON.stringify(patched) : patched;
}

/** @type {import("expo/config-plugins").ConfigPlugin} */
const withSentrySkipUpload = (config) => {
  config = withXcodeProject(config, (cfg) => {
    const phases = cfg.modResults.hash?.project?.objects?.PBXShellScriptBuildPhase;
    if (!phases) return cfg;
    for (const phase of Object.values(phases)) {
      if (!phase || typeof phase !== "object" || typeof phase.shellScript !== "string") continue;
      phase.shellScript = patchShellScript(phase.shellScript);
    }
    return cfg;
  });

  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") return cfg;
    if (cfg.modResults.contents.includes(GRADLE_MARK)) return cfg;
    cfg.modResults.contents += GRADLE_SNIPPET;
    return cfg;
  });

  return config;
};

module.exports = withSentrySkipUpload;
module.exports.patchShellScript = patchShellScript;
