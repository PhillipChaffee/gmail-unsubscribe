import { RETRY } from "../constants";

export interface RetryOptions {
  maxAttempts?: number;
  baseMs?: number;
  capMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;

// The googleapis/gaxios error shapes are loose; narrow from `unknown` here only.
type ErrorShape = {
  status?: unknown;
  code?: unknown;
  message?: unknown;
  errors?: { reason?: unknown }[];
  response?: { status?: unknown; data?: { error?: unknown } };
};

const asShape = (err: unknown): ErrorShape =>
  typeof err === "object" && err !== null ? err : {};

/**
 * Finds the HTTP status wherever gaxios put it.
 *
 * @param err - Anything a Gmail call threw.
 * @returns Undefined when no HTTP response came back, e.g. a network failure.
 */
function statusOf(err: unknown): number | undefined {
  const e = asShape(err);
  for (const v of [e.status, e.response?.status, e.code]) {
    if (typeof v === "number") return v;
  }
  return undefined;
}

/**
 * Finds Google's machine-readable error reason, which tells a rate limit from a real 403.
 *
 * @param err - Anything a Gmail call threw.
 * @returns A reason such as `rateLimitExceeded`; undefined when the error carries none.
 */
function reasonOf(err: unknown): string | undefined {
  const e = asShape(err);
  const dataErr = e.response?.data?.error;
  const nested =
    typeof dataErr === "object" && dataErr !== null
      ? (dataErr as ErrorShape).errors?.[0]?.reason
      : undefined;
  const reason = e.errors?.[0]?.reason ?? nested;
  return typeof reason === "string" ? reason : undefined;
}

/**
 * True for failures that waiting can fix: 429, any 5xx, and a 403 that is really a rate limit.
 *
 * @param err - Anything a Gmail call threw.
 * @returns False for errors without an HTTP status, so network failures are not retried.
 */
export function isRetryableGmailError(err: unknown): boolean {
  const status = statusOf(err);
  if (status === undefined) return false;
  if (status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR)
    return true;
  if (status === HTTP_FORBIDDEN) {
    const reason = reasonOf(err);
    return reason === "rateLimitExceeded" || reason === "userRateLimitExceeded";
  }
  return false;
}

/**
 * True when only a new sign-in helps: a 401, or a refresh token Google no longer accepts.
 *
 * @param err - Anything a Gmail call or its token refresh threw.
 * @returns Whether the caller should report the session as expired.
 */
export function isAuthError(err: unknown): boolean {
  if (statusOf(err) === HTTP_UNAUTHORIZED) return true;
  const e = asShape(err);
  if (e.response?.data?.error === "invalid_grant") return true;
  return typeof e.message === "string" && /invalid_grant/.test(e.message);
}

/**
 * Retries fn on retryable Gmail errors, with exponential backoff and full jitter (RETRY).
 *
 * @param fn - Called again from scratch on each attempt.
 * @param opts - Overrides for RETRY, plus the clock and randomness for tests.
 * @returns The first success. Rejects with the last error, unwrapped.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? RETRY.maxAttempts;
  const baseMs = opts.baseMs ?? RETRY.baseMs;
  const capMs = opts.capMs ?? RETRY.capMs;
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxAttempts || !isRetryableGmailError(err)) throw err;
      await sleep(
        random() * Math.min(capMs, baseMs * RETRY.factor ** (attempt - 1)),
      );
    }
  }
}
