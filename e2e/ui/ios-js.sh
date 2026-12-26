#!/usr/bin/env bash
# Puts this commit's JavaScript in an iPhone app that's already built, the way Xcode does.
#   bash e2e/ui/ios-js.sh path/to/Rapidual.app
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
app=$(cd "$1" && pwd)
cd "$root/apps/consumer"
npx expo export:embed --platform ios --dev false --reset-cache --entry-file "$(node -p 'require.resolve("expo-router/entry")')" --bundle-output /tmp/main.js --assets-dest "$app"
"$(find "$root/node_modules" -path "*osx-bin/hermesc" | head -1)" -emit-binary -O -w -out "$app/main.jsbundle" /tmp/main.js
# The app changed, so sign it again the way the build did: for this Mac, with what it's allowed to do left as it was.
codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$app"
