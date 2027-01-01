const mockUpload = jest.fn(async (..._a: unknown[]): Promise<{ error: unknown }> => ({ error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { storage: { from: (bucket: string) => ({ upload: (...a: unknown[]) => mockUpload(bucket, ...a), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.test/${bucket}/${p}` } }) }) } } }));
const mockPicker = { ask: jest.fn(async () => ({ granted: true })), camera: jest.fn(async (_o: unknown): Promise<unknown> => ({ canceled: true })), library: jest.fn(async (_o: unknown): Promise<unknown> => ({ canceled: false, assets: [{ uri: "file:///a.jpg" }] })) };
jest.mock("expo-image-picker", () => ({ requestCameraPermissionsAsync: () => mockPicker.ask(), launchCameraAsync: (o: unknown) => mockPicker.camera(o), launchImageLibraryAsync: (o: unknown) => mockPicker.library(o) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "B6800000-0000-4000-8000-000000000001" }));

import { pickProductPhoto, uploadProductPhoto } from "@/partner/photo";

/** The smallest thing with a location section, a scan, and an end. */
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 71, 80, 0xff, 0xda, 0, 3, 1, 9, 9, 0xff, 0xd9]);
const file = (b: Uint8Array) => { global.fetch = jest.fn(async () => ({ arrayBuffer: async () => b.slice().buffer })) as unknown as typeof fetch; };
beforeEach(() => jest.clearAllMocks());

it("sends the picture without where it was taken, to the store's own folder", async () => {
  file(JPEG);
  expect(await uploadProductPhoto("s1", "file:///a.jpg")).toEqual({ url: "https://x.test/product-photos/s1/b6800000-0000-4000-8000-000000000001.jpg" });
  const [bucket, path, body, options] = mockUpload.mock.calls[0]!;
  expect([bucket, path]).toEqual(["product-photos", "s1/b6800000-0000-4000-8000-000000000001.jpg"]);
  expect([...new Uint8Array(body as ArrayBuffer)]).toEqual([0xff, 0xd8, 0xff, 0xda, 0, 3, 1, 9, 9, 0xff, 0xd9]);
  expect(options).toMatchObject({ contentType: "image/jpeg", upsert: false });
});

it("never sends a photo it couldn't clean", async () => {
  file(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]));
  expect(await uploadProductPhoto("s1", "file:///a.heic")).toEqual({ problem: "We can't use that kind of photo. Choose a JPEG or PNG." });
  global.fetch = jest.fn(async () => { throw new Error("gone"); }) as unknown as typeof fetch;
  expect(await uploadProductPhoto("s1", "file:///a.jpg")).toEqual({ problem: "That photo didn't open. Try another one." });
  expect(mockUpload).not.toHaveBeenCalled();
});

it("says when it didn't arrive", async () => {
  file(JPEG);
  mockUpload.mockResolvedValueOnce({ error: { message: "row-level security" } });
  expect(await uploadProductPhoto("s1", "file:///a.jpg")).toEqual({ problem: "The photo didn't upload. Try again." });
  mockUpload.mockRejectedValueOnce(new Error("network"));
  expect(await uploadProductPhoto("s1", "file:///a.jpg")).toEqual({ problem: "You're offline. That wasn't saved." });
});

it("opens the camera only when it may, and choosing a photo needs no permission", async () => {
  expect(await pickProductPhoto("camera")).toBeNull();
  mockPicker.ask.mockResolvedValueOnce({ granted: false });
  expect(await pickProductPhoto("camera")).toEqual({ problem: expect.stringContaining("Settings") });
  expect(mockPicker.camera).toHaveBeenCalledTimes(1);
  expect(await pickProductPhoto("library")).toEqual({ uri: "file:///a.jpg" });
  expect(mockPicker.ask).toHaveBeenCalledTimes(2);
});
