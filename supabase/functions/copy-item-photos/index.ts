import { recordBackendError } from "../_shared/backendErrors.ts";
import { adminClient, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { cleanPhoto } from "../../../packages/shared/src/photoBytes.ts";
import { PHOTO_MOST_BYTES, photoProblem, photoSize, privateAddress, safePhotoUrl } from "../../../packages/shared/src/imageCheck.ts";
import { caught, serve } from "../_shared/crash.ts";

// Copies a retailer's product photos from the links in its feed into our own storage, a few at a
// time, so a retailer changing its site can't break a tile. The app calls it until none are left.
// Admins only. It asks public https addresses by name, and nothing else.
const AT_ONCE = 5, EACH_CALL = 20, WAIT_MS = 12_000, HOPS = 3;

/** Every address the name leads to has to be a public one. */
async function isPublic(host: string): Promise<boolean> {
  const found = (await Promise.all((["A", "AAAA"] as const).map((type) => Deno.resolveDns(host, type).catch(() => [] as string[])))).flat();
  return found.length > 0 && !found.some(privateAddress);
}
async function download(link: string): Promise<{ bytes: Uint8Array } | { problem: string }> {
  let url = safePhotoUrl(link);
  for (let hop = 0; url && hop <= HOPS; hop += 1) {
    if (!(await isPublic(url.hostname))) return { problem: "We couldn't find the site the photo is on." };
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(WAIT_MS), headers: { accept: "image/jpeg,image/png" } });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      url = safePhotoUrl(res.headers.get("location") ?? "", url.href);
      continue;
    }
    if (!res.ok || !res.body) { await res.body?.cancel(); return { problem: res.status === 404 || res.status === 410 ? "The photo's link is broken." : `The photo's site said no (${res.status}).` }; }
    // Read only as much as we'd keep. A server can say one size and send another.
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body) { size += part.length; if (size > PHOTO_MOST_BYTES) return { problem: "The photo is over 5 MB." }; parts.push(part); }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.length; }
    return { bytes };
  }
  return { problem: "The photo's link leads somewhere we don't go." };
}
/** Where it is in our storage, or what's wrong with it. */
async function copy(chain: string, link: string): Promise<{ path: string } | { problem: string }> {
  try {
    const got = await download(link);
    if ("problem" in got) return got;
    const wrong = photoProblem(photoSize(got.bytes), got.bytes.length);
    if (wrong) return { problem: wrong };
    const photo = cleanPhoto(got.bytes);
    if (!photo) return { problem: "The photo's file is damaged." };
    const path = `items/${chain}/${crypto.randomUUID()}.${photo.type === "image/png" ? "png" : "jpg"}`;
    const { error } = await adminClient.storage.from("retail-assets").upload(path, photo.bytes, { contentType: photo.type, cacheControl: "31536000", upsert: false });
    return error ? { problem: "We couldn't save the photo. Try again." } : { path };
  } catch (e) {
    return { problem: e instanceof DOMException ? "The photo's site took too long." : "The photo's site didn't answer." };
  }
}

serve("copy-item-photos", async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const user = userClient(req);
    const { data: allowed } = await user.rpc("is_admin");
    if (allowed !== true) return json({ ok: false, message: "Admins only" }, 403);
    const chain = ((await req.json().catch(() => null)) as { chain?: unknown } | null)?.chain;
    if (typeof chain !== "string" || !/^[a-z_]{2,30}$/.test(chain)) return json({ ok: false, message: "Say which retailer" }, 400);
    const waiting = () => adminClient.from("chain_items").select("id, image_source", { count: "exact" }).eq("chain_id", chain).eq("image_waiting", true).order("id");
    const { data, count, error } = await waiting().limit(EACH_CALL);
    if (error) throw new Error("items");
    let added = 0, failed = 0;
    const list = [...(data ?? [])] as { id: string; image_source: string }[];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let item = list.shift(); item; item = list.shift()) {
        const done = await copy(chain, item.image_source);
        const { error: unsaved } = await user.rpc("set_item_image", { p_item: item.id, p_path: "path" in done ? done.path : null, p_problem: "problem" in done ? done.problem : null });
        if (unsaved) throw new Error("save");
        if ("path" in done) added += 1; else failed += 1;
      }
    }));
    return json({ ok: true, added, failed, left: Math.max(0, (count ?? 0) - (data ?? []).length) });
  } catch (e) {
    caught(req, e);
    await recordBackendError("copy-item-photos", e instanceof Error ? e.message : "copy failed", {});
    return json({ ok: false, message: "The photos stopped partway. Try again to finish." }, 500);
  }
});
