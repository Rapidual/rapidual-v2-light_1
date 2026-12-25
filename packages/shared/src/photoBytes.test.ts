import { describe, expect, it } from "vitest";
import { cleanPhoto } from "./photoBytes.ts";

// Real 24 by 16 photos made with an image library. Each has a location in Newport Beach,
// a camera called SecretPhone, and a note. The JPEGs are turned (orientation 6).
const bytes = (b64: string) => Uint8Array.from(Buffer.from(b64, "base64"));
const JPEG = bytes("/9j/4AAQSkZJRgABAQAAAQABAAD/4QCsRXhpZgAATU0AKgAAAAgAAwEPAAIAAAAMAAAAMgESAAMAAAABAAYAAIglAAQAAAABAAAAPgAAAABTZWNyZXRQaG9uZQAABAABAAIAAAACTgAAAAACAAUAAAADAAAAdAADAAIAAAACVwAAAAAEAAUAAAADAAAAjAAAAAAAAAAhAAAAAQAAACUAAAABAAAADAAAAAEAAAB1AAAAAQAAADcAAAABAAAAAQAAAAH//gAMU2VjcmV0Tm90Zf/bAEMACgcHCAcGCggICAsKCgsOGBAODQ0OHRUWERgjHyUkIh8iISYrNy8mKTQpISIwQTE0OTs+Pj4lLkRJQzxINz0+O//bAEMBCgsLDg0OHBAQHDsoIig7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7O//AABEIABAAGAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AOBt9I6fLWnb6R0+Wult9I6fLWnb6R0+WuetmHmcWXZrtqc1b6R0+Wiu5t9I6fLRXmzzDXc+3w+a+5uf/9k=");
const PROGRESSIVE = bytes("/9j/4AAQSkZJRgABAQAAAQABAAD/4QCsRXhpZgAATU0AKgAAAAgAAwEPAAIAAAAMAAAAMgESAAMAAAABAAYAAIglAAQAAAABAAAAPgAAAABTZWNyZXRQaG9uZQAABAABAAIAAAACTgAAAAACAAUAAAADAAAAdAADAAIAAAACVwAAAAAEAAUAAAADAAAAjAAAAAAAAAAhAAAAAQAAACUAAAABAAAADAAAAAEAAAB1AAAAAQAAADcAAAABAAAAAQAAAAH//gAMU2VjcmV0Tm90Zf/bAEMACgcHCAcGCggICAsKCgsOGBAODQ0OHRUWERgjHyUkIh8iISYrNy8mKTQpISIwQTE0OTs+Pj4lLkRJQzxINz0+O//bAEMBCgsLDg0OHBAQHDsoIig7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7O//CABEIABAAGAMBIgACEQEDEQH/xAAWAAEBAQAAAAAAAAAAAAAAAAAFAAT/xAAWAQEBAQAAAAAAAAAAAAAAAAADBAX/2gAMAwEAAhADEAAAAQNKekwNnKbc/8QAFhAAAwAAAAAAAAAAAAAAAAAAAAID/9oACAEBAAEFAlkLIWQshZCyP//EABcRAAMBAAAAAAAAAAAAAAAAAAADBCH/2gAIAQMBAT8BnqF1Yf/EABcRAAMBAAAAAAAAAAAAAAAAAAABBAL/2gAIAQIBAT8B3QOg/8QAFBABAAAAAAAAAAAAAAAAAAAAIP/aAAgBAQAGPwJf/8QAFRABAQAAAAAAAAAAAAAAAAAAAGH/2gAIAQEAAT8hiiiiii//2gAMAwEAAgADAAAAEFTP/8QAFxEBAAMAAAAAAAAAAAAAAAAAACExUf/aAAgBAwEBPxCuWt//xAAXEQEAAwAAAAAAAAAAAAAAAAAAITFh/9oACAECAQE/ENE1v//EABUQAQEAAAAAAAAAAAAAAAAAAAAx/9oACAEBAAE/EIkSJEiRP//Z");
const PNG = bytes("iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAIAAACDRijCAAAAFHRFWHRMb2NhdGlvbgBTZWNyZXRQbGFjZVLT7I0AAACkZVhJZk1NACoAAAAIAAMBDwACAAAADAAAADIBEgADAAAAAQAGAACIJQAEAAAAAQAAAD4AAAAAU2VjcmV0UGhvbmUAAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAHQAAwACAAAAAlcAAAAABAAFAAAAAwAAAIwAAAAAAAAAIQAAAAEAAAAlAAAAAQAAAAwAAAABAAAAdQAAAAEAAAA3AAAAAQAAAAEAAAABx2hWDAAAACZJREFUeF5jZGAI4GJgoByxMPAzUAWMGkQYjIYRYTAaRoTB4AsjAPYhAlXeFHKbAAAAAElFTkSuQmCC");
const says = (b: Uint8Array) => Buffer.from(b).toString("latin1");
/** Everything from the picture on, which has to come through as it was. */
const picture = (b: Uint8Array) => says(b).slice(says(b).indexOf("\xff\xda"));

describe("cleanPhoto", () => {
  it.each([["a JPEG", JPEG], ["a progressive JPEG", PROGRESSIVE]])("takes the place and the phone out of %s, and leaves the picture", (_name, photo) => {
    expect(says(photo)).toContain("SecretPhone");
    const clean = cleanPhoto(photo);
    expect(clean?.type).toBe("image/jpeg");
    expect(says(clean!.bytes)).not.toMatch(/Secret/);
    expect(picture(clean!.bytes)).toBe(picture(photo));
  });

  it("keeps which way is up, and only that", () => {
    const text = says(cleanPhoto(JPEG)!.bytes);
    const at = text.indexOf("Exif");
    expect(text.slice(at + 14, at + 32)).toBe("\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0");
    expect(text.indexOf("Exif", at + 4)).toBe(-1);
    expect(cleanPhoto(cleanPhoto(JPEG)!.bytes)!.bytes).toEqual(cleanPhoto(JPEG)!.bytes);
  });

  it("drops anything hidden after the picture", () => {
    const longer = Uint8Array.from([...JPEG, ...JPEG]);
    expect(cleanPhoto(longer)!.bytes).toEqual(cleanPhoto(JPEG)!.bytes);
  });

  it("takes notes out of a PNG", () => {
    expect(says(PNG)).toContain("SecretPlace");
    const clean = cleanPhoto(PNG);
    expect(clean?.type).toBe("image/png");
    expect(says(clean!.bytes)).not.toMatch(/Secret|eXIf|tEXt/);
    expect(says(clean!.bytes)).toMatch(/IHDR[^]*IDAT[^]*IEND/);
  });

  it("won't send half a photo, or something else", () => {
    expect(cleanPhoto(JPEG.subarray(0, JPEG.length - 2))).toBeNull();
    expect(cleanPhoto(JPEG.subarray(0, 200))).toBeNull();
    expect(cleanPhoto(PNG.subarray(0, PNG.length - 12))).toBeNull();
    expect(cleanPhoto(bytes(""))).toBeNull();
    expect(cleanPhoto(Uint8Array.from(Buffer.from("<html>hello</html>")))).toBeNull();
  });
});
