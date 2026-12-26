import { describe, expect, it } from "vitest";
import { photoProblem, photoSize, privateAddress, safePhotoUrl } from "./imageCheck.ts";

const png = (w: number, h: number) => { const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
const frame = (w: number, h: number) => [0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 0, 0, 0, 0];
const jpeg = (w: number, h: number, turn = 1) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, ...frame(w, h)]);

describe("a photo from a feed", () => {
  it("is measured from the file, and turned the way it's shown", () => {
    expect(photoSize(png(800, 600))).toEqual({ width: 800, height: 600 });
    expect(photoSize(jpeg(1200, 400))).toEqual({ width: 1200, height: 400 });
    expect(photoSize(jpeg(1200, 400, 6))).toEqual({ width: 400, height: 1200 });
    expect([new Uint8Array(0), new TextEncoder().encode("<html>Not found</html>"), Uint8Array.from([0xff, 0xd8, 0xff])].map(photoSize)).toEqual([null, null, null]);
  });
  it("has to be big enough, and not a strip", () => {
    expect(photoProblem({ width: 1000, height: 1000 }, 9000)).toBeNull();
    expect(photoProblem({ width: 900, height: 320 }, 9000)).toBeNull();
    expect(photoProblem({ width: 120, height: 90 }, 9000)).toBe("The photo is too small: 120 by 90.");
    expect(photoProblem({ width: 1600, height: 300 }, 9000)).toContain("long strip");
    expect(photoProblem({ width: 1000, height: 1000 }, 6_000_000)).toContain("5 MB");
    expect(photoProblem(null, 20)).toContain("isn't a JPEG or PNG");
  });
});

describe("where we'll ask for one", () => {
  it("is a public https name", () => {
    expect(safePhotoUrl("https://img.example.com/a.jpg?w=800")?.hostname).toBe("img.example.com");
    expect(safePhotoUrl("/b.jpg", "https://img.example.com/a.jpg")?.href).toBe("https://img.example.com/b.jpg");
    for (const bad of ["http://img.example.com/a.jpg", "https://user:pw@img.example.com/a", "https://img.example.com:8443/a", "https://127.0.0.1/a", "https://[::1]/a", "https://0x7f000001/a", "https://2130706433/a", "https://localhost/a", "https://db.internal/a", "https://metadata.google.internal/x", "ftp://a.com/x", "file:///etc/passwd", "nonsense"]) expect(safePhotoUrl(bad), bad).toBeNull();
  });
  it("and never an address inside a network", () => {
    for (const ip of ["10.0.0.4", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ["23.45.67.89", "172.32.0.1", "2606:4700::1111", "::ffff:23.4.5.6"]) expect(privateAddress(ip), ip).toBe(false);
  });
});
