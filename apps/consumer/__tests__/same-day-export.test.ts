const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
const mockShare = jest.fn(async (_: unknown) => ({}));
jest.mock("react-native", () => ({ Platform: { OS: "ios" }, Share: { share: (c: unknown) => mockShare(c) } }));
const mockWrote: Record<string, string> = {};
jest.mock("expo-file-system", () => ({ Paths: { cache: "cache" }, File: class { uri: string; exists = false; constructor(_: string, name: string) { this.uri = `file:///cache/${name}`; } create() {} delete() {} write(body: string) { mockWrote[this.uri] = body; } } }));

import { exportSameDay, toCsv } from "@/admin/sameday/export";

const order = { order: "AB12CD", money: "test", stores: "Target + Dick's, \"Outdoors\"", with_laundry: true, charged_cents: 2646, stars: null };
beforeEach(() => { jest.clearAllMocks(); mockRpc.mockResolvedValue({ data: { money: "test", orders: [order], routes: [] }, error: null }); });

it("writes dollars, blanks for what isn't known, and nothing a spreadsheet would run", () => {
  expect(toCsv([order, { ...order, stores: "=HYPERLINK(1)", charged_cents: -500, with_laundry: false }])).toBe(
    'order,money,stores,with_laundry,charged_usd,stars\r\nAB12CD,test,"Target + Dick\'s, ""Outdoors""",yes,26.46,\r\nAB12CD,test,\'=HYPERLINK(1),no,-5.00,\r\n');
});
it("hands over a file whose name says it was test money", async () => {
  expect(await exportSameDay("orders", "2026-12-01", "2026-12-31")).toBeNull();
  const url = "file:///cache/same-day-orders-test-2026-12-01-to-2026-12-31.csv";
  expect(mockShare).toHaveBeenCalledWith({ url });
  expect(mockWrote[url]).toContain("AB12CD");
});
it("says why there's no file, and never hands over an empty one", async () => {
  expect(await exportSameDay("routes", "2026-12-01", "2026-12-31")).toContain("WashHQ's real address");
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: "x" }, status: 404 });
  expect(await exportSameDay("all", "2026-12-01", "2026-12-31")).toContain("0123");
  expect(mockShare).not.toHaveBeenCalled();
});
