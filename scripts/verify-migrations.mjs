#!/usr/bin/env node
/**
 * Read-only migration catalog check. Never talks to a database.
 *
 *   node scripts/verify-migrations.mjs
 *   node scripts/verify-migrations.mjs --json
 *   node scripts/verify-migrations.mjs --dir path --retired path --above 70
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");
export const FILE_NAME = /^(\d{4})_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;
export const PENDING_ABOVE = 70;

export function parseArgs(argv) {
  const out = { json: false, dir: "", retired: "", reserved: "", above: PENDING_ABOVE, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--dir") out.dir = argv[++i] ?? "";
    else if (arg === "--retired") out.retired = argv[++i] ?? "";
    else if (arg === "--reserved") out.reserved = argv[++i] ?? "";
    else if (arg === "--above") out.above = Number(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

export function loadRetired(path) {
  if (!path || !existsSync(path)) return new Set();
  const found = new Set();
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    if (!line) continue;
    if (!/^\d+$/.test(line.split(/\s+/)[0] ?? "")) {
      throw new Error(`malformed retired version line: ${raw.trim()}`);
    }
    found.add(Number(line.split(/\s+/)[0]));
  }
  return found;
}

export function listMigrationFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
}

/** Strip SQL comments and strings so leftover quotes and parentheses can be counted. */
export function stripSqlNoise(sql) {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    if (two === "--") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? sql.length : nl;
      continue;
    }
    if (two === "/*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) return { text: out, error: "unclosed block comment" };
      i = end + 2;
      continue;
    }
    if (sql[i] === "'") {
      i += 1;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return { text: out, error: "unclosed string literal" };
      out += "''";
      continue;
    }
    if (sql[i] === "$") {
      const tag = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length);
        if (close === -1) return { text: out, error: `unclosed dollar quote ${tag[0]}` };
        i = close + tag[0].length;
        out += "$$";
        continue;
      }
    }
    out += sql[i];
    i += 1;
  }
  return { text: out, error: null };
}

export function sqlSanity(sql, file) {
  const issues = [];
  if (sql.includes("\0")) issues.push(`${file}: NUL byte`);
  if (/^<<<<<<<|^>>>>>>>|^=======/m.test(sql)) issues.push(`${file}: merge conflict markers`);
  if (!sql.trim()) {
    issues.push(`${file}: empty`);
    return issues;
  }
  const stripped = stripSqlNoise(sql);
  if (stripped.error) issues.push(`${file}: ${stripped.error}`);
  const text = stripped.text;
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (depth < 0) {
      issues.push(`${file}: unmatched closing parenthesis`);
      break;
    }
  }
  if (depth > 0) issues.push(`${file}: unclosed parenthesis`);
  if (!/\b(create|alter|drop|insert|update|delete|comment|grant|revoke|do|select)\b/i.test(sql)) {
    issues.push(`${file}: no SQL statement keyword`);
  }
  return issues;
}

export function verifyMigrations({
  dir,
  retiredPath,
  reservedPath,
  above = PENDING_ABOVE,
} = {}) {
  const checks = [];
  const pending = [];
  const files = listMigrationFiles(dir);
  const push = (status, id, detail) => checks.push({ status, id, detail });

  if (!existsSync(dir)) {
    push("fail", "migrations.dir", `missing ${dir}`);
    return report(checks, pending);
  }
  if (files.length === 0) {
    push("fail", "migrations.empty", "no .sql files in supabase/migrations");
    return report(checks, pending);
  }

  let retired = new Set();
  let reserved = new Set();
  try {
    retired = loadRetired(retiredPath);
  } catch (error) {
    push("fail", "migrations.retired", error.message);
  }
  try {
    reserved = loadRetired(reservedPath);
  } catch (error) {
    push("fail", "migrations.reserved", error.message);
  }

  const versions = [];
  const byPrefix = new Map();
  for (const name of files) {
    const match = FILE_NAME.exec(name);
    if (!match) {
      push("fail", "migrations.name", `${name} is not NNNN_snake_case.sql`);
      continue;
    }
    const version = Number(match[1]);
    versions.push({ name, version });
    const list = byPrefix.get(match[1]) ?? [];
    list.push(name);
    byPrefix.set(match[1], list);
    const sql = readFileSync(join(dir, name), "utf8");
    for (const issue of sqlSanity(sql, name)) push("fail", "migrations.syntax", issue);
  }

  for (const [prefix, names] of byPrefix) {
    if (names.length > 1) {
      push("fail", "migrations.duplicate", `duplicate prefix ${prefix}: ${names.join(", ")}`);
    }
  }
  if (![...checks].some((c) => c.id === "migrations.duplicate")) {
    push("pass", "migrations.duplicate", "no duplicate prefixes");
  }

  const ordered = [...versions].sort((a, b) => a.version - b.version || a.name.localeCompare(b.name));
  let monotonic = true;
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].version <= ordered[i - 1].version) {
      monotonic = false;
      push("fail", "migrations.monotonic", `${ordered[i].name} is not above ${ordered[i - 1].name}`);
    }
  }
  if (monotonic && ordered.length) {
    push("pass", "migrations.monotonic", `strictly monotonic ${ordered[0].name} → ${ordered[ordered.length - 1].name}`);
  }

  if (ordered.length) {
    const have = new Set(ordered.map((row) => row.version));
    const gaps = [];
    for (let n = ordered[0].version; n < ordered[ordered.length - 1].version; n += 1) {
      if (!have.has(n) && !retired.has(n) && !reserved.has(n)) gaps.push(String(n).padStart(4, "0"));
    }
    const held = [];
    for (let n = ordered[0].version; n < ordered[ordered.length - 1].version; n += 1) {
      if (!have.has(n) && reserved.has(n) && !retired.has(n)) held.push(String(n).padStart(4, "0"));
    }
    if (gaps.length) push("warn", "migrations.gaps", `unretired gaps: ${gaps.join(", ")}`);
    else if (held.length) push("warn", "migrations.gaps", `reserved gaps still open: ${held.join(", ")}`);
    else push("pass", "migrations.gaps", "gaps are retired, reserved, or absent");
  }

  const syntaxFails = checks.filter((c) => c.id === "migrations.syntax" && c.status === "fail");
  if (!syntaxFails.length && versions.length) {
    push("pass", "migrations.syntax", `${versions.length} files passed syntax sanity`);
  }

  for (const row of ordered) {
    if (row.version > above) pending.push(row.name);
  }
  if (pending.length) {
    push("pass", "migrations.pending", `pending above ${String(above).padStart(4, "0")}: ${pending.join(", ")}`);
  } else {
    push("warn", "migrations.pending", `no migration files above ${String(above).padStart(4, "0")}`);
  }

  return report(checks, pending, ordered);
}

function report(checks, pending, ordered = []) {
  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  return {
    ok: fail === 0,
    fail,
    warn,
    checks,
    pending,
    latest: ordered.length ? ordered[ordered.length - 1].name : null,
    count: ordered.length,
  };
}

export function formatHuman(result) {
  const lines = [];
  for (const check of result.checks) {
    lines.push(`${check.status.padEnd(4)} ${check.id}: ${check.detail}`);
  }
  lines.push("");
  lines.push("Pending migrations above 0070:");
  if (!result.pending.length) lines.push("  (none)");
  for (const name of result.pending) lines.push(`  ${name}`);
  lines.push("");
  lines.push(result.ok ? `migrations ok (${result.count} files, ${result.warn} warn)` : `migrations failed (${result.fail} fail, ${result.warn} warn)`);
  return lines.join("\n");
}

function usage() {
  return "usage: node scripts/verify-migrations.mjs [--json] [--dir DIR] [--retired FILE] [--reserved FILE] [--above N]";
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exit(2);
  }
  if (args.help) {
    console.log(usage());
    process.exit(0);
  }
  const dir = args.dir ? resolve(args.dir) : join(DEFAULT_ROOT, "supabase", "migrations");
  const retiredPath = args.retired ? resolve(args.retired) : join(DEFAULT_ROOT, "scripts", "retired-migration-versions.txt");
  const reservedPath = args.reserved ? resolve(args.reserved) : join(DEFAULT_ROOT, "scripts", "reserved-migration-versions.txt");
  const result = verifyMigrations({ dir, retiredPath, reservedPath, above: Number.isFinite(args.above) ? args.above : PENDING_ABOVE });
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else console.log(formatHuman(result));
  process.exit(result.ok ? 0 : 1);
}
