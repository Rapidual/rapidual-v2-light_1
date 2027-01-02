import { useState } from "react";
import { Linking, View } from "react-native";
import { PRIVACY_URL, SUPPORT_URL, TERMS_URL } from "@rapidual/shared";
import { Button, Text } from "@rapidual/ui";

/** Under every way to make an account. */
export function LegalNote() {
  const [failed, setFailed] = useState(false);
  const open = (url: string) => { setFailed(false); Linking.openURL(url).catch(() => setFailed(true)); };
  return (
    <View className="mt-4" testID="legal-note">
      <Text variant="footnote" className="text-center">By making an account, you agree to our Terms and Privacy Policy.</Text>
      <View className="flex-row flex-wrap justify-center">
        <Button title="Terms" variant="ghost" size="md" onPress={() => open(TERMS_URL)} testID="legal-terms" />
        <Button title="Privacy Policy" variant="ghost" size="md" onPress={() => open(PRIVACY_URL)} testID="legal-privacy" />
        <Button title="Help" variant="ghost" size="md" onPress={() => open(SUPPORT_URL)} testID="legal-support" />
      </View>
      {failed ? <Text variant="footnote" accessibilityRole="alert" className="text-danger text-center">That page didn't open. Try again.</Text> : null}
    </View>
  );
}
