import { assertEquals } from "jsr:@std/assert@1";
import { redactSecrets, requestDirections } from "./mapbox.ts";
import type { LonLat } from "./types.ts";

/** SYNTHETIC TEST DATA. Coordinates in this file are invented fixtures. */
const LABEL = "SYNTHETIC TEST DATA";
const TOKEN = "sk.test-token-do-not-log";

Deno.test("directions uses mapbox/driving, hides the token, and reports NoRoute", async () => {
  assertEquals(LABEL, "SYNTHETIC TEST DATA");
  const seen: string[] = [];
  const logs: unknown[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  for (const method of methods) {
    console[method] = (...args: unknown[]) => {
      logs.push(args);
    };
  }
  try {
    const points: LonLat[] = [
      { lng: 20.5, lat: 10.25 },
      { lng: 21.5, lat: 11.25 },
    ];
    const failed = await requestDirections(points, TOKEN, (url) => {
      seen.push(String(url));
      return Promise.resolve(new Response(JSON.stringify({
        code: "NoRoute",
        message: `No route for ${TOKEN}`,
      }), { status: 200 }));
    });
    assertEquals(failed.ok, false);
    if (!failed.ok) {
      assertEquals(failed.code, "NoRoute");
      assertEquals(failed.message.includes(TOKEN), false);
    }
    const segment = await requestDirections(points, TOKEN, () =>
      Promise.resolve(new Response(JSON.stringify({ code: "NoSegment", message: "No segment" }), { status: 200 })));
    assertEquals(segment.ok, false);
    if (!segment.ok) assertEquals(segment.code, "NoSegment");

    const ok = await requestDirections(points, TOKEN, (url) => {
      seen.push(String(url));
      return Promise.resolve(new Response(JSON.stringify({
        code: "Ok",
        routes: [{ legs: [{ distance: 12.4, duration: 3 }] }],
      }), { status: 200 }));
    });
    assertEquals(ok, { ok: true, legs: [{ distance: 12.4, duration: 3 }] });
  } finally {
    console.log = original.log;
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    console.debug = original.debug;
  }

  assertEquals(JSON.stringify(logs).includes(TOKEN), false);
  const url = new URL(seen[0]!);
  assertEquals(url.origin + url.pathname, "https://api.mapbox.com/directions/v5/mapbox/driving/20.500000,10.250000;21.500000,11.250000");
  assertEquals(url.searchParams.get("access_token"), TOKEN);
  assertEquals(seen.join("").includes("mapbox/driving"), true);
});

Deno.test("a directions failure does not echo the request url", async () => {
  const result = await requestDirections(
    [{ lng: 20.5, lat: 10.25 }, { lng: 21.5, lat: 11.25 }],
    TOKEN,
    () => Promise.reject(new Error(`network ${TOKEN}`)),
  );
  assertEquals(result, { ok: false, code: "error", message: "Directions request failed" });
  assertEquals(redactSecrets(`access_token=${TOKEN}`, TOKEN).includes(TOKEN), false);
});

Deno.test("more than 25 coordinates are refused before fetch", async () => {
  const coords: LonLat[] = Array.from({ length: 26 }, (_, index) => ({ lng: 20 + index * 0.01, lat: 10 }));
  let called = false;
  const result = await requestDirections(coords, TOKEN, () => {
    called = true;
    return Promise.reject(new Error("fetch"));
  });
  assertEquals(called, false);
  assertEquals(result.ok, false);
});
