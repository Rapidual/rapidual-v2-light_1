"""Turns off iOS's own password suggestions on a simulator that's shut down. Give it the simulator's data folder."""
import os
import plistlib
import sys

data = sys.argv[1]
FILES = [
    "Containers/Shared/SystemGroup/systemgroup.com.apple.configurationprofiles/Library/ConfigurationProfiles/UserSettings.plist",
    "Containers/Shared/SystemGroup/systemgroup.com.apple.configurationprofiles/Library/ConfigurationProfiles/EffectiveUserSettings.plist",
    "Library/UserConfigurationProfiles/EffectiveUserSettings.plist",
    "Library/UserConfigurationProfiles/PublicInfo/PublicEffectiveUserSettings.plist",
]
for name in FILES:
    path = os.path.join(data, name)
    found = os.path.exists(path)
    settings = plistlib.load(open(path, "rb")) if found else {}
    settings.setdefault("restrictedBool", {}).setdefault("allowPasswordAutoFill", {})["value"] = False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as out:
        plistlib.dump(settings, out)
    print("Changed" if found else "Made", name)
