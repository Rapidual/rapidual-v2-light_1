import { adminClient } from "./clients.ts";

/**
 * One writer for private.backend_errors. #27 and #28 rebase onto this module.
 * Do not call record_backend_error from an edge function directly.
 *
 * Contract:
 * - Redaction of API keys, card numbers, and whsec_ values lives only in
 *   public.record_backend_error (migration 0013). This helper does not redact.
 * - A failed write is never swallowed. The helper logs it with console.error
 *   and throws BackendErrorNotRecorded.
 * - The caller decides the HTTP result. A webhook path that must answer 500
 *   still returns 500 after it catches this error. Other callers may retry,
 *   continue, or fail the request.
 */
export class BackendErrorNotRecorded extends Error {
  readonly source: string;
  override readonly cause: unknown;

  constructor(source: string, cause: unknown) {
    super("backend error was not recorded");
    this.name = "BackendErrorNotRecorded";
    this.source = source;
    this.cause = cause;
  }
}

/** A customer outcome. The row is stored and acknowledged so the cron does not page. */
export async function recordBackendInfo(
  source: string,
  message: string,
  context: Record<string, string> = {},
): Promise<void> {
  try {
    const { error } = await adminClient.rpc("record_backend_info", {
      p_source: source,
      p_message: message,
      p_context: context,
    });
    if (error) {
      console.error("record_backend_info", source, error);
      throw new BackendErrorNotRecorded(source, error);
    }
  } catch (error) {
    if (error instanceof BackendErrorNotRecorded) throw error;
    console.error("record_backend_info", source, error);
    throw new BackendErrorNotRecorded(source, error);
  }
}

/** One open row per source and message. A repeat refreshes last_seen instead of inserting. */
export async function recordOpenBackendError(
  source: string,
  message: string,
  context: Record<string, string> = {},
): Promise<void> {
  try {
    const { error } = await adminClient.rpc("record_open_backend_error", {
      p_source: source,
      p_message: message,
      p_context: context,
    });
    if (error) {
      console.error("record_open_backend_error", source, error);
      throw new BackendErrorNotRecorded(source, error);
    }
  } catch (error) {
    if (error instanceof BackendErrorNotRecorded) throw error;
    console.error("record_open_backend_error", source, error);
    throw new BackendErrorNotRecorded(source, error);
  }
}

export async function recordBackendError(
  source: string,
  message: string,
  context: Record<string, string> = {},
): Promise<void> {
  try {
    const { error } = await adminClient.rpc("record_backend_error", {
      p_source: source,
      p_message: message,
      p_context: context,
    });
    if (error) {
      console.error("record_backend_error", source, error);
      throw new BackendErrorNotRecorded(source, error);
    }
  } catch (error) {
    if (error instanceof BackendErrorNotRecorded) throw error;
    console.error("record_backend_error", source, error);
    throw new BackendErrorNotRecorded(source, error);
  }
}
