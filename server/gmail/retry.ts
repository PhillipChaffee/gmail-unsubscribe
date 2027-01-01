import { classifyHttpError, statusOf, type Failure } from "../util/httpRetry";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const SECOND_MS = 1000;

// The googleapis error bodies are loose; narrow from `unknown` here only.
interface ApiError {
  message?: unknown;
  errors?: { reason?: unknown }[];
  details?: { reason?: unknown; retryDelay?: unknown }[];
}
type ErrorShape = ApiError & { response?: { data?: { error?: unknown } } };

const asShape = (err: unknown): ErrorShape =>
  typeof err === "object" && err !== null ? err : {};

/**
 * The places Google may describe a failure: the error itself and the API error in its response body.
 *
 * @param err - Anything a Gmail call threw.
 * @returns Both, the second one empty when there is no response body.
 */
function apiErrors(err: unknown): ApiError[] {
  const e = asShape(err);
  return [e, asShape(e.response?.data?.error)];
}

const LIMIT_REASONS = new Set<unknown>([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "RATE_LIMIT_EXCEEDED",
]);
/** Limits that last for hours, whatever status they come with. */
const LONG_LIMIT = /\bper day\b|\(Mail sending\)/i;
const RETRY_AFTER_TIME = /retry after:?\s*(\d{4}-\d\d-\d\dT[\d:.]+Z)/i;

/**
 * Gmail says when to come back in the message ("Retry after 2026-11-03T12:00:00Z") or in RetryInfo ("30s").
 *
 * @param err - Anything a Gmail call threw.
 * @param now - Epoch milliseconds that the time in a message is compared with.
 * @returns Every usable wait, in milliseconds.
 */
function gmailWaits(err: unknown, now: number): number[] {
  return apiErrors(err).flatMap(({ message, details = [] }) => {
    const at = RETRY_AFTER_TIME.exec(String(message))?.[1];
    const delays = details.map((d) => parseFloat(String(d.retryDelay)));
    return [
      at ? Date.parse(at) - now : NaN,
      ...delays.map((seconds) => seconds * SECOND_MS),
    ].filter((ms) => ms >= 0);
  });
}

/**
 * Adds Gmail's own ways to report a limit to classifyHttpError: a 403 with a rate-limit reason, and its retry times.
 *
 * @param err - Anything a Gmail call threw.
 * @param now - Epoch milliseconds, to turn a retry time into a wait.
 * @returns A limit with the longest wait Gmail named. Limits that last for hours are `permanent`.
 */
export function classifyGmailError(err: unknown, now: number): Failure {
  const byStatus = classifyHttpError(err, now);
  const errors = apiErrors(err);
  const limitedByReason =
    statusOf(err) === HTTP_FORBIDDEN &&
    errors
      .flatMap((e) => [...(e.errors ?? []), ...(e.details ?? [])])
      .some((d) => LIMIT_REASONS.has(d.reason));
  if (byStatus.kind !== "limited" && !limitedByReason) return byStatus;

  const waits = gmailWaits(err, now);
  if (byStatus.kind === "limited" && byStatus.waitMs !== undefined)
    waits.push(byStatus.waitMs);
  if (waits.length > 0) return { kind: "limited", waitMs: Math.max(...waits) };
  const lastsHours = errors.some((e) => LONG_LIMIT.test(String(e.message)));
  return { kind: lastsHours ? "permanent" : "limited" };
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
