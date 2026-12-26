/**
 * Everything the app talks to, on this machine: the local Supabase, our real Edge Functions,
 * and a fake Stripe, all behind one address the way the hosted project has one.
 *
 * Start Supabase first:
 *   supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeStripe } from "./fake-stripe.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Below 32768, where Linux doesn't hand out ports on its own.
const GATE = 24600, STRIPE = 24601;
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".ttf": "font/ttf", ".ico": "image/x-icon", ".json": "application/json", ".jpg": "image/jpeg" };

/** The local project's address and keys. It stops the run if that isn't this machine. */
export function localSupabase() {
  // The one without Docker, from e2e/native/start.mjs.
  if (process.env.LOCAL_SUPABASE) return JSON.parse(fs.readFileSync(process.env.LOCAL_SUPABASE, "utf8"));
  const status = spawnSync("supabase", ["status", "-o", "env"], { encoding: "utf8", cwd: ROOT });
  const value = (name) => new RegExp(`^${name}="?([^"\\n]+)"?$`, "m").exec(status.stdout ?? "")?.[1];
  const api = value("API_URL"), anon = value("ANON_KEY"), service = value("SERVICE_ROLE_KEY"), db = value("DB_URL");
  if (!api || !anon || !service || !db) { console.error("Local Supabase isn't running. Start it first."); process.exit(1); }
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(api)) { console.error("Refusing to run: this isn't a local server."); process.exit(1); }
  return { api, anon, service, db };
}

/**
 * `out` holds each function's log. `site` is a folder to serve at the same address, for the web build.
 * `delay` holds each request that many milliseconds, the way a phone's signal does. `asked` lists them all.
 * The key "local" works in place of the real one, so an app can be built before Supabase starts.
 */
export async function startStack({ out, needed, site = null, delay = 0 }) {
  const { api, anon, service, db } = localSupabase();
  const functions = fs.readdirSync(path.join(ROOT, "supabase/functions")).filter((f) => fs.existsSync(path.join(ROOT, "supabase/functions", f, "index.ts")));
  for (const name of needed) if (!functions.includes(name)) { console.error(`No function called ${name}.`); process.exit(1); }
  const ports = Object.fromEntries(needed.map((name, i) => [name, 24610 + i]));
  const secret = () => crypto.randomBytes(16).toString("hex");
  const WEBHOOK = "whsec_" + secret(), HQ = secret(), JOB = secret();
  const env = {
    ...process.env, SUPABASE_URL: api, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service,
    STRIPE_SECRET_KEY: "sk_test_localdummy0000", STRIPE_WEBHOOK_SECRET: WEBHOOK, WASHHQ_FN_SECRET: HQ, SHOP_ORDERS_SECRET: JOB,
    FAKE_STRIPE_URL: `http://127.0.0.1:${STRIPE}`, DENO_NO_PACKAGE_JSON: "1", NO_COLOR: "1",
  };
  // No Apple key, on purpose: that's how the app ships until there is one.
  for (const name of ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"]) delete env[name];

  // The push secret lives in the database's vault. Without one the function can only fail.
  const seeded = spawnSync("psql", [db, "-v", "ON_ERROR_STOP=1", "-qAt", "-c", "select vault.create_secret(encode(extensions.gen_random_bytes(16), 'hex'), 'push_dispatch_secret') where not exists (select 1 from vault.secrets where name = 'push_dispatch_secret')"], { encoding: "utf8" });
  if (seeded.status !== 0) { console.error(seeded.stderr || "psql is missing"); process.exit(1); }

  const children = needed.map((name) => {
    const log = fs.openSync(path.join(out, `${name}.log`), "w");
    return spawn(process.env.DENO ?? "deno", [
      "run", "--allow-all", "--no-lock", "--node-modules-dir=none",
      "--preload", path.join(ROOT, "qa/pr45-webhook/fake-stripe-fetch.ts"),
      ...(name === "copy-item-photos" ? ["--preload", path.join(ROOT, "e2e/fake-photos.ts")] : []),
      "--config", path.join(ROOT, "supabase/functions/deno.json"),
      path.join(ROOT, "supabase/functions", name, "index.ts"),
    ], { env: { ...env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${ports[name]}` }, stdio: ["ignore", log, log] });
  });
  const stripe = await startFakeStripe({ port: STRIPE, webhookUrl: `http://127.0.0.1:${ports["stripe-webhook"]}`, webhookSecret: WEBHOOK });

  const keyed = (headers) => {
    const h = { ...headers };
    if (h.apikey === "local") h.apikey = anon;
    if (h.authorization === "Bearer local") h.authorization = `Bearer ${anon}`;
    return h;
  };
  const route = (url) => {
    const fn = /^\/functions\/v1\/([a-z0-9-]+)/.exec(url)?.[1];
    if (fn) return ports[fn] ? new URL(`http://127.0.0.1:${ports[fn]}${url}`) : null;
    if (url.startsWith("/fake-stripe/")) return new URL(url.slice("/fake-stripe".length), `http://127.0.0.1:${STRIPE}`);
    return new URL(url.replace("apikey=local", `apikey=${encodeURIComponent(anon)}`), api);
  };
  const file = (url) => {
    const at = path.join(site, path.normalize(decodeURIComponent(url.split("?")[0])).replace(/^(\.\.[/\\])+/, ""));
    return fs.existsSync(at) && fs.statSync(at).isFile() ? at : path.join(site, "index.html");
  };
  const asked = [];
  const gate = http.createServer(async (req, res) => {
    if (site && !/^\/(functions|rest|auth|storage|realtime|fake-stripe)\//.test(req.url)) {
      const at = file(req.url);
      res.writeHead(200, { "content-type": TYPES[path.extname(at)] ?? "application/octet-stream" });
      return fs.createReadStream(at).pipe(res);
    }
    const to = route(req.url);
    if (req.method !== "OPTIONS") asked.push(`${req.method} ${req.url.split("?")[0]}`);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (!to) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"code":"NOT_FOUND","message":"Requested function was not found"}'); }
    const up = http.request(to, { method: req.method, headers: { ...keyed(req.headers), host: to.host } }, (back) => { res.writeHead(back.statusCode, back.headers); back.pipe(res); });
    up.on("error", (e) => { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ message: e.code })); });
    return req.pipe(up);
  });
  // Live updates come over a web socket.
  gate.on("upgrade", (req, socket, head) => {
    const to = route(req.url);
    const up = net.connect(Number(to.port), to.hostname, () => {
      up.write(`${req.method} ${to.pathname}${to.search} HTTP/1.1\r\n${Object.entries({ ...keyed(req.headers), host: to.host }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      up.write(head); up.pipe(socket); socket.pipe(up);
    });
    for (const s of [up, socket]) s.on("error", () => { up.destroy(); socket.destroy(); });
  });
  await new Promise((ready) => gate.listen(GATE, "127.0.0.1", ready));

  const stop = () => {
    for (const child of children) child.kill();
    gate.close(); gate.closeAllConnections?.();
    stripe.server.close(); stripe.server.closeAllConnections?.();
  };
  try {
    const until = Date.now() + 180_000;
    for (const name of needed) {
      while (!(await fetch(`http://127.0.0.1:${ports[name]}`, { method: "OPTIONS" }).then(() => true, () => false))) {
        if (Date.now() > until) throw new Error(`${name} never started. See ${path.join(out, `${name}.log`)}`);
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  } catch (e) { stop(); throw e; }
  /** What the database does each minute: charges, holds to give back, refunds. */
  const settle = async () => {
    const raw = JSON.stringify({ requested_at: Math.floor(Date.now() / 1000) });
    const res = await fetch(`http://127.0.0.1:${ports["settle-shop-orders"]}`, { method: "POST", headers: { "content-type": "application/json", "x-job-signature": crypto.createHmac("sha256", JOB).update(raw).digest("hex") }, body: raw });
    if (!res.ok) throw new Error(`The charge step said ${res.status}: ${(await res.text()).slice(0, 200)}`);
  };
  return { settle, url: `http://127.0.0.1:${GATE}`, stripeUrl: `http://127.0.0.1:${STRIPE}`, env, stripe, db, api, service, functions, asked, stop };
}
