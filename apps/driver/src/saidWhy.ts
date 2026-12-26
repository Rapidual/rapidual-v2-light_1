export const OFFLINE = "You're offline. Try again when you're connected.";

type Failure = { message?: unknown; code?: unknown; name?: unknown };
const read = (error: unknown): Failure => (typeof error === "object" && error !== null ? error : {});

export function noAnswer(error: unknown): boolean {
  const { message, name, code } = read(error);
  if (name === "FunctionsFetchError" || name === "FunctionsRelayError" || name === "AbortError") return true;
  if (typeof code === "string" && code !== "") return false;
  return typeof message === "string" && /network|failed to fetch|fetch failed|timed? ?out|aborted|connection/i.test(message);
}

const MACHINE = /relation|violates|constraint|column|permission denied|jwt|syntax|schema|operator|null value|duplicate key|function |row-level|unexpected|http|json|undefined|statement timeout|"/i;

export function saidWhy(error: unknown, fallback = "That didn't save. Try again."): string {
  if (noAnswer(error)) return OFFLINE;
  const { message, code } = read(error);
  if (typeof code !== "string" || code === "") return fallback;
  if (typeof message !== "string" || message.trim() === "" || MACHINE.test(message)) return fallback;
  return message;
}
