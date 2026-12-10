import { adminClient } from "./clients.ts";

/**
 * One writer for private.backend_errors. Redaction of API keys, card numbers,
 * and whsec_ values lives only in public.record_backend_error (migration 0013).
 * #27 and the other edge functions should call this helper, not the RPC directly.
 */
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
    if (error) console.error("backend error was not recorded", source);
  } catch {
    console.error("backend error was not recorded", source);
  }
}
