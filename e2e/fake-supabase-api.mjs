/** Supabase's Management API, as far as deploying functions goes: one project, on this machine. The real CLI can deploy to it too, with --profile. */
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import { brotliDecompressSync } from "node:zlib";

export const FAKE_REF = "mockmockmockmockmock", FAKE_TOKEN = `sbp_${"0123456789abcdef".repeat(3).slice(0, 40)}`;

export function startFakeSupabase({ port = 24602, secrets = [], backup = new Date().toISOString() } = {}) {
  const fns = new Map(), bodies = new Map(), log = [];
  const up = (q, slug, body) => {
    const was = fns.get(slug), g = (k) => q.get(k) ?? undefined;
    const f = { id: was?.id ?? randomUUID(), slug, name: g("name") ?? was?.name ?? slug, status: "ACTIVE", version: (was?.version ?? 0) + 1, created_at: was?.created_at ?? Date.now(), updated_at: Date.now(), verify_jwt: q.has("verify_jwt") ? q.get("verify_jwt") === "true" : was?.verify_jwt ?? true, entrypoint_path: g("entrypoint_path") ?? was?.entrypoint_path, import_map_path: g("import_map_path"), ezbr_sha256: createHash("sha256").update(body).digest("hex") };
    // Supabase refuses a bundle that isn't what its fingerprint says.
    if (g("ezbr_sha256") && g("ezbr_sha256") !== f.ezbr_sha256) return null;
    fns.set(slug, f); bodies.set(slug, body); return f;
  };
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const body = Buffer.concat(parts), u = new URL(req.url, "http://x"), path = u.pathname.replace(`/v1/projects/${FAKE_REF}`, ""), json = (status, v) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(v)); };
      log.push(`${req.method} ${path}`);
      if (req.headers.authorization !== `Bearer ${FAKE_TOKEN}`) return json(401, { message: "Unauthorized" });
      const one = /^\/functions\/([a-z0-9-]+)(\/body)?$/.exec(path);
      if (path === "") return json(200, { id: FAKE_REF, ref: FAKE_REF, name: "This machine", organization_id: "o", region: "us-west-1", created_at: "2026-01-01T00:00:00Z", status: "ACTIVE_HEALTHY", database: { host: "x", version: "17.6.1", postgres_engine: "17", release_channel: "ga" } });
      if (path === "/secrets" && req.method === "GET") return json(200, secrets.map(([name, value]) => ({ name, value: createHash("sha256").update(value).digest("hex") })));
      if (path === "/database/backups") return json(200, { region: "us-west-1", walg_enabled: true, pitr_enabled: false, backups: backup ? [{ is_physical_backup: true, status: "COMPLETED", inserted_at: backup }] : [] });
      if (path === "/functions" && req.method === "GET") return json(200, [...fns.values()]);
      if (path === "/functions" && req.method === "PUT") return json(200, { functions: [...fns.values()] });
      if (path === "/functions" && req.method === "POST") { if (fns.has(u.searchParams.get("slug"))) return json(409, { message: "exists" }); const f = up(u.searchParams, u.searchParams.get("slug"), body); return f ? json(201, f) : json(400, { message: "bad bundle" }); }
      if (one && !fns.has(one[1])) return json(404, { message: "Function not found" });
      if (one?.[2]) { const b = bodies.get(one[1]); res.setHeader("content-type", "application/octet-stream"); return res.end(b.subarray(0, 4).toString("latin1") === "EZBR" ? brotliDecompressSync(b.subarray(4)) : b); }
      if (one && req.method === "PATCH") { const f = up(u.searchParams, one[1], body); return f ? json(200, f) : json(400, { message: "bad bundle" }); }
      if (one && req.method === "DELETE") { fns.delete(one[1]); bodies.delete(one[1]); return json(200, {}); }
      json(404, { message: `Nothing at ${path}` });
    });
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done({ url: `http://127.0.0.1:${port}`, fns, bodies, log, up: (slug, body, more = {}) => up(new URLSearchParams(more), slug, body), stop: () => server.close() })));
}
if (process.argv[1]?.endsWith("fake-supabase-api.mjs")) { const s = await startFakeSupabase(); console.log(`Up at ${s.url}. Token: ${FAKE_TOKEN}`); }
