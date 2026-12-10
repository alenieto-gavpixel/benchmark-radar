export type SuggestionStage = "search" | "ai" | "validation" | "website";

export class CompetitorSuggestionError extends Error {
  constructor(readonly stage: SuggestionStage, readonly original: unknown) {
    super(`Competitor suggestion failed during ${stage}`);
  }
}

export async function inSuggestionStage<T>(
  stage: SuggestionStage,
  operation: () => T | Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof CompetitorSuggestionError) throw error;
    throw new CompetitorSuggestionError(stage, error);
  }
}

const sensitiveKey = /authorization|cookie|headers?|password|secret|token|api[\W_]*key/i;

function redactString(value: string, secrets: string[]): string {
  let result = value;
  for (const secret of secrets) {
    if (secret) result = result.replaceAll(secret, "[redacted]");
  }
  return result
    .replace(/(https?:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/(\bauthorization["']?\s*[:=]\s*["']?)(?:Bearer|Basic)\s+[^\s,;"']+/gi, "$1[redacted]")
    .replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [redacted]")
    .replace(/((?:authorization|password|secret|token|api[_-]?key)\s*["']?\s*[:=]\s*["']?)[^\s,;"'&}]+/gi, "$1[redacted]")
    .slice(0, 4000);
}

function sanitize(value: unknown, secrets: string[], depth = 0): unknown {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed !== value) return sanitize(parsed, secrets, depth + 1);
    } catch {
      // The response body may be plain text.
    }
    return redactString(value, secrets);
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 5) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, secrets, depth + 1));
  if (typeof value !== "object") return String(value);
  return Object.fromEntries(
    Object.entries(value).slice(0, 30).map(([key, item]) => [
      redactString(key, secrets),
      sensitiveKey.test(key) ? "[redacted]" : sanitize(item, secrets, depth + 1),
    ]),
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? value as Record<string, unknown>
    : undefined;
}

export function logSuggestionFailure(stage: SuggestionStage, error: unknown): void {
  const details = record(error);
  const response = record(details?.response);
  const secrets = [
    process.env.FIRECRAWL_API_KEY,
    process.env.ANTHROPIC_API_KEY,
    process.env.APP_PASSWORD,
    process.env.GUEST_PASSWORD,
    process.env.SESSION_SECRET,
  ].filter((value): value is string => Boolean(value));
  const body = response?.data ?? details?.error ?? details?.details;
  const status = details?.status ?? response?.status;
  const message = error instanceof Error
    ? error.message
    : typeof details?.message === "string" ? details.message : String(error);
  console.error("[competitor-suggestions] request failed", {
    stage,
    message: sanitize(message, secrets),
    ...(typeof status === "number" ? { status } : {}),
    ...(typeof details?.code === "string" ? { code: sanitize(details.code, secrets) } : {}),
    ...(body !== undefined ? { body: sanitize(body, secrets) } : {}),
  });
}
