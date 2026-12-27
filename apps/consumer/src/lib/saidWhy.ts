/** What to tell someone when a call to the server fails. The database's own text never shows. */
export const OFFLINE = "You're offline. Try again when you're connected.";

/** A connection that's there and too slow. Telling someone with bars that they're offline only confuses them. */
export const TOO_SLOW = "That took too long. Check your signal and try again.";
export const tookTooLong = (message: unknown): boolean => typeof message === "string" && /timed? ?out/i.test(message);

type Failure = { message?: unknown; code?: unknown; name?: unknown };
const read = (error: unknown): Failure => (typeof error === "object" && error !== null ? error : {});

/** No answer came back. The server may or may not have done it. */
export function noAnswer(error: unknown): boolean {
  const { message, name, code } = read(error);
  if (name === "FunctionsFetchError" || name === "FunctionsRelayError" || name === "AbortError") return true;
  // Postgres always sends a code. A dropped connection never does.
  if (typeof code === "string" && code !== "") return false;
  return typeof message === "string" && /network|failed to fetch|fetch failed|timed? ?out|aborted|connection/i.test(message);
}

/** Words Postgres or the API wrote, not us. */
const MACHINE = /relation|violates|constraint|column|permission denied|jwt|syntax|schema|operator|null value|duplicate key|function |row-level|unexpected|http|json|undefined|statement timeout|"/i;

/** Our own sentence from the server when there is one. Otherwise the fallback. */
export function saidWhy(error: unknown, fallback = "That didn't save. Try again."): string {
  if (noAnswer(error)) return tookTooLong(read(error).message) ? TOO_SLOW : OFFLINE;
  const { message, code } = read(error);
  // Our sentences are raised in the database, so they come with a code. A crash or an outage page doesn't.
  if (typeof code !== "string" || code === "") return fallback;
  if (typeof message !== "string" || message.trim() === "" || MACHINE.test(message)) return fallback;
  const words = message.trim();
  return /[.!?]$/.test(words) ? words : `${words}.`;
}
