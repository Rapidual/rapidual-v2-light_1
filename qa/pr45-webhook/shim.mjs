// Minimal PostgREST stand-in for the stripe-webhook function. Backed by the local Postgres via psql.
// Test-only. Supports: POST /rest/v1/rpc/<fn> (named args), GET/PATCH /rest/v1/<table> with eq/neq/is filters.
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const ENV = { ...process.env, PGHOST: "127.0.0.1", PGPORT: process.env.PGPORT ?? "54428", PGUSER: "postgres" };
export const faults = { readTables: new Set(), rpcFail: new Set() , log: [] };
// Functions that return rows, not one value.
const SETOF = new Set(["claim_job_holds", "claim_due_laundry_retry", "decide_bag_count", "start_order_refund", "payout_accounts_due", "claim_driver_payouts", "claim_shop_payments", "partner_accounts_due", "claim_partner_payouts", "same_day_branches"]);
const q = (v) => v === null || v === undefined ? "NULL" : typeof v === "number" || typeof v === "boolean" ? String(v) : "'" + (typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll("'", "''") + "'";
async function sql(text) {
  const { stdout } = await run("psql", ["-X", "-At", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", text], { env: ENV, maxBuffer: 1 << 24 });
  return stdout.trim();
}
export { sql };
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error("bad ident " + s); return '"' + s + '"'; };
// compare as text so uuid/int columns work without knowing types
function whereText(params) {
  const parts = [];
  for (const [k, v] of params) {
    if (["select", "order", "limit", "columns"].includes(k)) continue;
    const m = /^(eq|neq|is|in)\.(.*)$/.exec(v);
    if (!m) throw new Error("unsupported filter " + k + "=" + v);
    if (m[1] === "in") parts.push(ident(k) + "::text in (" + m[2].slice(1, -1).split(",").map((x) => q(x.replace(/^"|"$/g, ""))).join(", ") + ")");
    else if (m[1] === "is") parts.push(ident(k) + " is " + (m[2] === "null" ? "null" : m[2]));
    else parts.push(ident(k) + "::text " + (m[1] === "eq" ? "=" : "<>") + " " + q(m[2]));
  }
  return parts.length ? " where " + parts.join(" and ") : "";
}
export function startShim(port) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    let body = "";
    for await (const c of req) body += c;
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    try {
      // A test token is "user-<uuid>". Real tokens are never used here.
      if (url.pathname === "/auth/v1/user") {
        const id = /^Bearer user-([0-9a-f-]{36})$/.exec(req.headers.authorization ?? "")?.[1];
        return id ? send(200, { id, aud: "authenticated", role: "authenticated", email: "qa@rapidual.test" }) : send(401, { message: "invalid token" });
      }
      const m = /^\/rest\/v1\/(.+)$/.exec(url.pathname);
      if (!m) return send(404, { message: "not found" });
      const target = m[1];
      faults.log.push(req.method + " " + target);
      if (target.startsWith("rpc/")) {
        const fn = target.slice(4);
        if (faults.rpcFail.has(fn)) return send(500, { message: "injected rpc failure", code: "XX000" });
        const args = body ? JSON.parse(body) : {};
        const a = Object.entries(args).map(([k, v]) => ident(k) + " => " + q(v)).join(", ");
if (SETOF.has(fn)) return send(200, JSON.parse(await sql("select coalesce(json_agg(t), '[]'::json) from public." + ident(fn) + "(" + a + ") t")));
        const out = await sql("select coalesce(to_json(public." + ident(fn) + "(" + a + "))::text, 'null')");
        return send(200, JSON.parse(out));
      }
      const table = target;
      if (!["orders", "retail_orders", "profiles", "payments", "jobs", "job_charges", "stops", "depots", "app_settings"].includes(table)) return send(404, { message: "table " + table });
      if (req.method === "GET") {
        if (faults.readTables.has(table)) return send(500, { message: "injected read failure", code: "XX000" });
        const cols = (url.searchParams.get("select") ?? "*").replace(/\s+/g, "");
        if (cols !== "*" && !/^[a-z_0-9,]+$/.test(cols)) throw new Error("bad select " + cols);
        const out = await sql("select coalesce(json_agg(t),'[]'::json) from (select " + cols + " from public." + ident(table) + whereText(url.searchParams) + ") t");
        const rows = JSON.parse(out);
        if ((req.headers.accept ?? "").includes("vnd.pgrst.object")) return rows.length === 1 ? send(200, rows[0]) : send(406, { message: "no row" });
        return send(200, rows);
      }
      if (req.method === "PATCH") {
        const patch = JSON.parse(body);
        const set = Object.entries(patch).map(([k, v]) => ident(k) + " = " + q(v)).join(", ");
        const out = await sql("with u as (update public." + ident(table) + " set " + set + whereText(url.searchParams) + " returning *) select coalesce(json_agg(u),'[]'::json) from u");
        return send(200, JSON.parse(out));
      }
      return send(405, { message: "method" });
    } catch (e) {
      const text = String(e.stderr ?? e.message ?? e);
      const raised = /ERROR:\s+(.*)/.exec(text)?.[1];
      return send(raised ? 400 : 500, { message: (raised ?? text).slice(0, 300), code: raised ? "P0001" : "XX000", hint: /HINT:\s+(.*)/.exec(text)?.[1] ?? null, details: /DETAIL:\s+(.*)/.exec(text)?.[1] ?? null });
    }
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r(server)));
}
