// Expo's winter runtime installs lazy globals that `require` on first use.
// Jest 30 forbids that require between tests, so resolve them during setup.
void globalThis.TextDecoder;
void globalThis.TextDecoderStream;
void globalThis.TextEncoderStream;
void globalThis.URL;
void globalThis.URLSearchParams;
void globalThis.DOMException;
void globalThis.__ExpoImportMetaRegistry;
void globalThis.structuredClone;
void globalThis.fetch;

require("@testing-library/react-native/matchers");

jest.mock("expo-task-manager", () => ({
  defineTask: jest.fn(),
}));

jest.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  requestBackgroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  hasStartedLocationUpdatesAsync: jest.fn().mockResolvedValue(false),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

jest.mock("./src/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: { session: { access_token: "driver-session-token" } },
      }),
    },
    channel: jest.fn(),
    removeChannel: jest.fn().mockResolvedValue("ok"),
    realtime: { setAuth: jest.fn().mockResolvedValue(undefined) },
  },
}));
