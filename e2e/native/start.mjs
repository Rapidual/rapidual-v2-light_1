/**
 * The local Supabase without Docker: plain Postgres, with Supabase's own sign-in, data, and storage servers beside it.
 * GitHub's Apple silicon Macs run the iPhone simulator well and can't run Docker, so the iPhone check uses this.
 *
 *   node e2e/native/start.mjs --dump DIR --bin DIR --work DIR
 *
 * --dump is what dump.sh made. --bin holds `auth` and its migrations, `postgrest`, and `storage/dist`.
 * It writes WORK/supabase.json, and with LOCAL_SUPABASE set to that file, e2e/stack.mjs uses this one.
 * Live updates aren't here: the app hears nothing pushed, the way it would on a bad connection.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const option = (name) => { const i = process.argv.indexOf(name); if (i < 0) { console.error(`${name} is missing`); process.exit(1); } return path.resolve(process.argv[i + 1]); };
const dump = option("--dump"), bin = option("--bin"), work = option("--work");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = { db: 54422, auth: 54423, rest: 54424, storage: 54425, api: 54421 };

// It carries on by itself, so the next step can start.
if (!process.argv.includes("--here")) {
  fs.mkdirSync(work, { recursive: true });
  const log = fs.openSync(path.join(work, "start.log"), "w");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), "--here"], { detached: true, stdio: ["ignore", log, log] });
  let over = false;
  child.on("exit", () => { over = true; });
  const until = Date.now() + 240_000;
  while (!fs.existsSync(path.join(work, "supabase.json"))) {
    if (over || Date.now() > until) { console.error(fs.readFileSync(path.join(work, "start.log"), "utf8").slice(-6000)); process.exit(1); }
    await new Promise((r) => setTimeout(r, 300));
  }
  child.unref();
  console.log(`Local Supabase is up. LOCAL_SUPABASE=${path.join(work, "supabase.json")}`);
  process.exit(0);
}

const secret = crypto.randomBytes(24).toString("hex");
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const key = (role) => {
  const said = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase-demo", role, exp: Math.floor(Date.now() / 1000) + 86400 })}`;
  return `${said}.${crypto.createHmac("sha256", secret).update(said).digest("base64url")}`;
};
const url = (user) => `postgresql://${user}@127.0.0.1:${PORT.db}/postgres`;
const pg = (name, args, more = {}) => execFileSync(path.join(process.env.PG_BIN ?? "", name), args, { stdio: ["ignore", "inherit", "inherit"], ...more });

const data = path.join(work, "db");
pg("initdb", ["-D", data, "-U", "supabase_admin", "--auth=trust", "--encoding=UTF8", "--locale=C"], { stdio: "ignore" });
pg("pg_ctl", ["-D", data, "-w", "-l", path.join(work, "db.log"), "-o", `-p ${PORT.db} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c max_connections=200`, "start"], { stdio: "ignore" });
const psql = (file, stop) => {
  const said = spawnSync(path.join(process.env.PG_BIN ?? "", "psql"), [url("supabase_admin"), "-X", "-q", "-o", "/dev/null", "-v", `ON_ERROR_STOP=${stop ? 1 : 0}`, "-f", file], { encoding: "utf8", maxBuffer: 1 << 28 });
  const wrong = said.stderr.split("\n").filter((l) => /ERROR|FATAL/.test(l));
  if (said.status !== 0 || (stop && wrong.length)) throw new Error(`${path.basename(file)}: ${said.stderr.slice(0, 2000)}`);
  return wrong;
};
psql(path.join(dump, "roles.sql"), false);
psql(path.join(HERE, "stand-ins.sql"), true);
// Supabase's own event triggers stay behind with the extensions they serve. Anything else that didn't copy stops it.
const wrong = psql(path.join(dump, "database.sql"), false).filter((l) => !/schema "public" already exists|event trigger "\w+" does not exist|function extensions\.(set_graphql_placeholder|grant_pg_\w+|pgrst_\w+)\(\) does not exist/.test(l));
if (wrong.length) { console.error(wrong.slice(0, 40).join("\n")); throw new Error(`${wrong.length} parts of the database didn't copy`); }

const run = (name, command, args, env, cwd) => {
  const log = fs.openSync(path.join(work, `${name}.log`), "w");
  const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ["ignore", log, log] });
  child.on("exit", (code) => { console.error(`${name} stopped (${code}).\n${fs.readFileSync(path.join(work, `${name}.log`), "utf8").slice(-3000)}`); process.exit(1); });
};
const api = `http://127.0.0.1:${PORT.api}`, anon = key("anon"), service = key("service_role");
run("auth", path.join(bin, "auth"), [], {
  GOTRUE_API_HOST: "127.0.0.1", PORT: String(PORT.auth), GOTRUE_API_PORT: String(PORT.auth), API_EXTERNAL_URL: api, GOTRUE_SITE_URL: "rapidual://", GOTRUE_URI_ALLOW_LIST: "rapidual://",
  // GitHub's Mac is slow enough that a new connection can take longer than the usual ten seconds.
  GOTRUE_API_MAX_REQUEST_DURATION: "24s", GOTRUE_DB_MAX_IDLE_POOL_SIZE: "5", GOTRUE_DB_CONN_MAX_IDLE_TIME: "0s",
  GOTRUE_DB_DRIVER: "postgres", GOTRUE_DB_DATABASE_URL: `${url("supabase_auth_admin")}?sslmode=disable`, GOTRUE_DB_MIGRATIONS_PATH: path.join(bin, "auth-migrations"),
  GOTRUE_JWT_SECRET: secret, GOTRUE_JWT_EXP: "3600", GOTRUE_JWT_AUD: "authenticated", GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated", GOTRUE_JWT_ADMIN_ROLES: "service_role", GOTRUE_JWT_ISSUER: `${api}/auth/v1`,
  GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_MAILER_AUTOCONFIRM: "true", GOTRUE_DISABLE_SIGNUP: "false", GOTRUE_PASSWORD_MIN_LENGTH: "6", GOTRUE_RATE_LIMIT_EMAIL_SENT: "360000",
  GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED: "true", GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL: "10",
}, bin);
run("rest", path.join(bin, "postgrest"), [], {
  PGRST_DB_URI: url("authenticator"), PGRST_DB_SCHEMAS: "public,storage,graphql_public", PGRST_DB_EXTRA_SEARCH_PATH: "public,extensions", PGRST_DB_MAX_ROWS: "1000", PGRST_DB_ANON_ROLE: "anon",
  PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(PORT.rest),
}, bin);
fs.mkdirSync(path.join(work, "files"), { recursive: true });
run("storage", process.execPath, ["dist/start/server.js"], {
  ANON_KEY: anon, SERVICE_KEY: service, AUTH_JWT_SECRET: secret, PGRST_JWT_SECRET: secret, DATABASE_URL: url("supabase_storage_admin"), SERVER_HOST: "127.0.0.1", SERVER_PORT: String(PORT.storage), PORT: String(PORT.storage), ADMIN_PORT: "54426",
  STORAGE_BACKEND: "file", FILE_STORAGE_BACKEND_PATH: path.join(work, "files"), STORAGE_FILE_BACKEND_PATH: path.join(work, "files"), FILE_SIZE_LIMIT: "20971520", UPLOAD_FILE_SIZE_LIMIT: "52428800", UPLOAD_FILE_SIZE_LIMIT_STANDARD: "52428800",
  TENANT_ID: "stub", STORAGE_S3_REGION: "local", REGION: "local", GLOBAL_S3_BUCKET: "stub", STORAGE_S3_BUCKET: "stub", ENABLE_IMAGE_TRANSFORMATION: "false", IMAGE_TRANSFORMATION_ENABLED: "false", TUS_URL_PATH: "/storage/v1/upload/resumable", LOG_LEVEL: "warn",
}, path.join(bin, "storage"));

// One address in front of the three, the way the hosted project has one.
const to = (at) => (/^\/rest\/v1(?=[/?]|$)/.test(at) ? [PORT.rest, at.slice(8)] : at.startsWith("/auth/v1/") ? [PORT.auth, at.slice(8)] : at.startsWith("/storage/v1/") ? [PORT.storage, at.slice(11)] : null);
const gate = http.createServer((req, res) => {
  const [port, at] = to(req.url) ?? [];
  if (!port) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"message":"Not here"}'); }
  const headers = { ...req.headers, host: `127.0.0.1:${PORT.api}` };
  if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`;
  // The hosted gateway answers this for the data server. Only a browser asks.
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD", "access-control-expose-headers": "*" };
  if (req.method === "OPTIONS") { res.writeHead(200, cors); return res.end(); }
  const up = http.request({ host: "127.0.0.1", port, path: at || "/", method: req.method, headers }, (back) => { res.writeHead(back.statusCode, { ...back.headers, ...cors }); back.pipe(res); });
  up.on("error", (e) => { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ message: e.code })); });
  return req.pipe(up);
});
await new Promise((r) => gate.listen(PORT.api, "127.0.0.1", r));
const answers = async (at, headers = {}) => {
  for (let i = 0; i < 400; i++) { const res = await fetch(`${api}${at}`, { headers }).catch(() => null); if (res?.ok) return; await new Promise((r) => setTimeout(r, 300)); }
  throw new Error(`${at} never answered`);
};
await answers("/auth/v1/health");
await answers("/rest/v1/app_settings?select=key&limit=1", { apikey: service });
await answers("/storage/v1/bucket", { apikey: service });
fs.writeFileSync(path.join(work, "supabase.json"), JSON.stringify({ api, anon, service, db: url("supabase_admin") }));
console.log("Ready");
