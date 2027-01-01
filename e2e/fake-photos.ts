// Loaded with `deno run --preload` before copy-item-photos, in tests only. photos.example.test is a
// made-up site: one good photo, one too small, one missing, one that leads inside the network.
import { Buffer } from "node:buffer";
import { picture } from "./ui/people.mjs";

const real = globalThis.fetch, dns = Deno.resolveDns.bind(Deno);
const site: Record<string, () => Response> = {
  "/good.png": () => new Response(Buffer.from(picture([40, 110, 170])), { headers: { "content-type": "image/png" } }),
  "/moved.png": () => new Response(null, { status: 302, headers: { location: "/good.png" } }),
  "/tiny.png": () => new Response(Buffer.from(picture([40, 110, 170], 60)), { headers: { "content-type": "image/png" } }),
  "/inside.png": () => new Response(null, { status: 302, headers: { location: "https://inside.example.test/secret" } }),
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "photos.example.test") return Promise.resolve(site[url.pathname]?.() ?? new Response("gone", { status: 404 }));
  if (url.hostname.endsWith(".example.test")) throw new Error("It asked an address it shouldn't have");
  return real(input, init);
};
Deno.resolveDns = ((name: string, type: string) => {
  if (name === "photos.example.test") return Promise.resolve(type === "A" ? ["23.45.67.89"] : []);
  if (name === "inside.example.test") return Promise.resolve(type === "A" ? ["10.0.0.4"] : []);
  return (dns as unknown as (n: string, t: string) => Promise<string[]>)(name, type);
}) as unknown as typeof Deno.resolveDns;
