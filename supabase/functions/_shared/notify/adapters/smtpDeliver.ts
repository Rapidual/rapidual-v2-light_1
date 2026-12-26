import type { EmailPayload } from "../types.ts";
import type { SmtpConfig } from "./email.ts";

interface ByteConn {
  write(p: Uint8Array): Promise<number>;
  read(p: Uint8Array): Promise<number | null>;
  close(): void;
}

interface DenoNet {
  connect(options: { hostname: string; port: number }): Promise<ByteConn>;
  connectTls(options: { hostname: string; port: number }): Promise<ByteConn>;
  startTls(conn: ByteConn, options: { hostname: string }): Promise<ByteConn>;
}

function denoNet(): DenoNet {
  const deno = (globalThis as { Deno?: DenoNet }).Deno;
  if (!deno?.connect) throw new Error("smtp needs Deno");
  return deno;
}

async function readLine(conn: ByteConn, buffer: { rest: string }): Promise<string> {
  const chunk = new Uint8Array(1024);
  while (!buffer.rest.includes("\n")) {
    const n = await conn.read(chunk);
    if (n === null) break;
    buffer.rest += new TextDecoder().decode(chunk.subarray(0, n));
  }
  const at = buffer.rest.indexOf("\n");
  if (at < 0) {
    const line = buffer.rest;
    buffer.rest = "";
    return line.trimEnd();
  }
  const line = buffer.rest.slice(0, at).trimEnd();
  buffer.rest = buffer.rest.slice(at + 1);
  return line;
}

async function expectCode(conn: ByteConn, buffer: { rest: string }, prefix: string): Promise<void> {
  let line = await readLine(conn, buffer);
  while (line.length >= 4 && line[3] === "-") line = await readLine(conn, buffer);
  if (!line.startsWith(prefix)) throw new Error("smtp rejected");
}

async function writeCmd(conn: ByteConn, command: string): Promise<void> {
  const bytes = new TextEncoder().encode(`${command}\r\n`);
  let offset = 0;
  while (offset < bytes.length) offset += await conn.write(bytes.subarray(offset));
}

function b64(value: string): string {
  return btoa(value);
}

/** Minimal SMTP: EHLO, optional STARTTLS, AUTH LOGIN, one recipient. */
export async function deliverSmtp(config: SmtpConfig, payload: EmailPayload): Promise<void> {
  const net = denoNet();
  let conn: ByteConn = config.port === 465
    ? await net.connectTls({ hostname: config.host, port: config.port })
    : await net.connect({ hostname: config.host, port: config.port });
  const buffer = { rest: "" };
  try {
    await expectCode(conn, buffer, "220");
    await writeCmd(conn, "EHLO rapidual");
    await expectCode(conn, buffer, "250");
    if (config.port !== 465 && config.starttls) {
      await writeCmd(conn, "STARTTLS");
      await expectCode(conn, buffer, "220");
      conn = await net.startTls(conn, { hostname: config.host });
      buffer.rest = "";
      await writeCmd(conn, "EHLO rapidual");
      await expectCode(conn, buffer, "250");
    }
    if (config.user && config.pass) {
      await writeCmd(conn, "AUTH LOGIN");
      await expectCode(conn, buffer, "334");
      await writeCmd(conn, b64(config.user));
      await expectCode(conn, buffer, "334");
      await writeCmd(conn, b64(config.pass));
      await expectCode(conn, buffer, "235");
    }
    await writeCmd(conn, `MAIL FROM:<${payload.from.replace(/.*<([^>]+)>.*/, "$1")}>`);
    await expectCode(conn, buffer, "250");
    await writeCmd(conn, `RCPT TO:<${payload.to}>`);
    await expectCode(conn, buffer, "250");
    await writeCmd(conn, "DATA");
    await expectCode(conn, buffer, "354");
    const headers = [
      `From: ${payload.from}`,
      `To: ${payload.to}`,
      `Subject: ${payload.subject}`,
      payload.replyTo ? `Reply-To: ${payload.replyTo}` : null,
      `Message-ID: <${payload.idempotencyKey.replace(/[^A-Za-z0-9._-]/g, "")}@rapidual>`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      payload.text.replace(/^\./gm, ".."),
      ".",
    ].filter((line) => line !== null).join("\r\n");
    await writeCmd(conn, headers);
    await expectCode(conn, buffer, "250");
    await writeCmd(conn, "QUIT");
  } finally {
    try { conn.close(); } catch { /* closed after QUIT */ }
  }
}
