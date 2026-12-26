import { dropPhoto, keepPhoto, photoAt } from "@/staff/lib/photos";

const mockFiles = new Set<string>();
let mockFull = false;
jest.mock("expo-image-picker", () => ({}));
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) => parts.map((p) => (typeof p === "string" ? p : (p as { uri: string }).uri)).join("/");
  class File { uri: string; constructor(...p: unknown[]) { this.uri = join(p); } get exists() { return mockFiles.has(this.uri); } copy(to: File) { if (mockFull) throw new Error("no room"); mockFiles.add(to.uri); } delete() { mockFiles.delete(this.uri); } }
  class Directory { uri: string; exists = false; constructor(...p: unknown[]) { this.uri = join(p); } create() { return undefined; } }
  return { File, Directory, Paths: { get document() { return { uri: mockHome }; } } };
});
let mockHome = "file:///app-1/Documents";

it("keeps a photo where the phone won't clear it, and still finds it after the app updates", async () => {
  const ref = await keepPhoto("file:///tmp/bag.jpg");
  expect(ref).toMatch(/^proof:.*\.jpg$/);
  expect(photoAt(ref)).toMatch(/^file:\/\/\/app-1\/Documents\/proof\//);
  // An update moves the app's folder.
  mockHome = "file:///app-2/Documents";
  expect(photoAt(ref)).toMatch(/^file:\/\/\/app-2\/Documents\/proof\//);
  mockHome = "file:///app-1/Documents";
  expect(mockFiles.size).toBe(1);
  dropPhoto(ref);
  expect(mockFiles.size).toBe(0);
});

it("uses the camera's own copy when there's no room, and never deletes that one", async () => {
  mockFull = true;
  const ref = await keepPhoto("file:///tmp/bag.jpg");
  expect(ref).toBe("file:///tmp/bag.jpg");
  mockFiles.add(ref);
  dropPhoto(ref);
  expect(mockFiles.has(ref)).toBe(true);
  expect(photoAt(ref)).toBe(ref);
});
