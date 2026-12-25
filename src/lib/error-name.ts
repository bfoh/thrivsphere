/**
 * An error, safe to write in the server log. A failed query's own message
 * repeats the values it was given, which may be someone's private words.
 */
export function errorName(err: unknown): string {
  if (!(err instanceof Error)) return "error";
  const code = (err as { code?: unknown }).code ?? (err.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" || typeof code === "number" ? `${err.name} ${code}` : err.name;
}
