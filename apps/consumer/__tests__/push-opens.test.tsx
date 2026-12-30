import { act, render } from "@testing-library/react-native";

const mockPush = jest.fn();
let mockLast: unknown = null, mockTap: ((r: unknown) => void) | null = null, mockSession: { user: { id: string } } | null = null;
const mockStored: Record<string, string> = {};
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
const mockRouter = { push: (p: string) => mockPush(p) };
jest.mock("expo-notifications", () => ({
  getLastNotificationResponseAsync: async () => mockLast, addNotificationResponseReceivedListener: (f: (r: unknown) => void) => { mockTap = f; return { remove: jest.fn() }; },
  addPushTokenListener: () => ({ remove: jest.fn() }), setNotificationHandler: jest.fn(), setNotificationCategoryAsync: async () => undefined, getPermissionsAsync: async () => ({ status: "undetermined" }),
}));
jest.mock("expo-secure-store", () => ({ getItemAsync: async (k: string) => mockStored[k] ?? null, setItemAsync: async (k: string, v: string) => { mockStored[k] = v; }, deleteItemAsync: async () => undefined }));
jest.mock("@/lib/supabase", () => ({ supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }) } } }));
jest.mock("@/store/session", () => ({ useSession: (pick: (s: unknown) => unknown) => pick({ session: mockSession }) }));
jest.mock("@/data/repo", () => ({ savePushToken: jest.fn(), removePushToken: jest.fn() }));
jest.mock("@/lib/live", () => ({ currentUserId: async () => null }));

import { usePushRegistration } from "@/lib/push";

const ORDER = "0a000001-0000-4000-8000-000000000001";
const tap = (id: string, url: string) => ({ actionIdentifier: "expo.modules.notifications.actions.DEFAULT", notification: { request: { identifier: id, content: { data: { url } } } } });
const Host = () => { usePushRegistration(); return null; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
beforeEach(() => { mockPush.mockClear(); mockLast = null; mockTap = null; mockSession = null; for (const k of Object.keys(mockStored)) delete mockStored[k]; });

it("a tap that started the app waits for the sign-in, then opens the item swap", async () => {
  mockLast = tap("n1", `/shop/order/${ORDER}`);
  const app = await render(<Host />);
  await settle();
  expect(mockPush).not.toHaveBeenCalled();
  mockSession = { user: { id: "me" } };
  await app.rerender(<Host />);
  await settle();
  expect(mockPush.mock.calls).toEqual([[`/shop/order/${ORDER}`]]);
});

it("opens once, even when iOS hands over the same tap again on the next launch", async () => {
  mockSession = { user: { id: "me" } };
  mockLast = tap("n2", `/orders/${ORDER}`);
  const first = await render(<Host />);
  await settle();
  await first.unmount();
  await render(<Host />);
  await settle();
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("a tap while it's open goes straight there, and a link that isn't ours goes nowhere", async () => {
  mockSession = { user: { id: "me" } };
  await render(<Host />);
  await settle();
  await act(async () => { mockTap?.(tap("n3", `/receipt/${ORDER}`)); mockTap?.(tap("n4", "https://example.com/x")); });
  await settle();
  expect(mockPush.mock.calls).toEqual([[`/receipt/${ORDER}`]]);
});
