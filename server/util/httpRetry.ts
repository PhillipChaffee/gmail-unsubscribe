import { setTimeout as delay } from "node:timers/promises";
import { RETRY } from "../constants";

/**
 * What a failed request means for the next try:
 * - limited: the server refused it for now. Every request to that server waits, `waitMs` at least when it said so.
 * - transient: this one request hit a passing fault (5xx, dropped connection).
 * - permanent: trying again won't help.
 */
export type Failure =
  | { kind: "limited"; waitMs?: number }
  | { kind: "transient" }
  | { kind: "permanent" };

export interface RetryOptions {
  /** Reads the server's errors. Wrap classifyHttpError to add an API's own error format. */
  classify?: (err: unknown, now: number) => Failure;
  /** Tries per request when failures are transient. Waiting for a limit is bounded by maxWaitMs instead. */
  maxAttempts?: number;
  /** A request that would have to wait past this, counted from its start, fails with the server's error. */
  maxWaitMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  random?: () => number;
  now?: () => number;
}

const HTTP_REQUEST_TIMEOUT = 408;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;
const HTTP_SERVICE_UNAVAILABLE = 503;
const SECOND_MS = 1000;

/** Network errors worth another try. A host that doesn't resolve or a bad certificate is not. */
const TRANSIENT_CODES = new Set<unknown>([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** What this module reads from a response: Node's fetch, undici and node-fetch each have their own class. */
interface HttpResponse {
  status: number;
  headers: { get: (name: string) => string | null };
}

/** A fetch response that isn't a success, thrown so that HttpRetrier can read it. */
export class HttpStatusError extends Error {
  readonly status: number;
  constructor(
    readonly response: HttpResponse,
    detail?: string,
  ) {
    const status = `HTTP ${String(response.status)}`;
    super(detail ? `${status}: ${detail}` : status);
    this.name = "HttpStatusError";
    this.status = response.status;
  }
}

// Errors come from fetch, gaxios and undici, whose shapes are loose; narrow from `unknown` here only.
interface HttpErrorShape {
  status?: unknown;
  code?: unknown;
  cause?: { code?: unknown } | null;
  response?: { status?: unknown; headers?: Partial<HttpResponse["headers"]> };
}

const asShape = (err: unknown): HttpErrorShape =>
  typeof err === "object" && err !== null ? err : {};

/**
 * Finds the HTTP status wherever the HTTP library put it.
 *
 * @param err - Anything a request threw.
 * @returns Undefined when no HTTP response came back, e.g. a network failure.
 */
export function statusOf(err: unknown): number | undefined {
  const e = asShape(err);
  return [e.status, e.response?.status, e.code].find(
    (v) => typeof v === "number",
  );
}

/**
 * Reads Retry-After, which holds delay-seconds or an HTTP date (RFC 9110 §10.2.3).
 *
 * @param value - The raw header; null when the server sent none.
 * @param now - Epoch milliseconds that a date is compared with.
 * @returns The wait in milliseconds, 0 for a past date, undefined when there is nothing usable.
 */
export function parseRetryAfter(
  value: string | null,
  now: number,
): number | undefined {
  if (!value) return undefined;
  const at = /^\s*\d+\s*$/.test(value)
    ? now + Number(value) * SECOND_MS
    : Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * Classifies by status, Retry-After and network error code; covers any standard HTTP server.
 *
 * @param err - Anything a request threw.
 * @param now - Epoch milliseconds, for a Retry-After that holds a date.
 * @returns `permanent` for anything it doesn't recognize, bugs included.
 */
export function classifyHttpError(err: unknown, now: number): Failure {
  const e = asShape(err);
  const status = statusOf(err);
  if (status === undefined) {
    const passing = [e.code, e.cause?.code].some((c) => TRANSIENT_CODES.has(c));
    return { kind: passing ? "transient" : "permanent" };
  }
  const header = e.response?.headers?.get?.("retry-after") ?? null;
  const waitMs = parseRetryAfter(header, now);
  if (waitMs !== undefined && status === HTTP_SERVICE_UNAVAILABLE)
    return { kind: "limited", waitMs };
  if (status === HTTP_TOO_MANY_REQUESTS)
    return waitMs === undefined
      ? { kind: "limited" }
      : { kind: "limited", waitMs };
  const passing =
    status === HTTP_REQUEST_TIMEOUT || status >= HTTP_SERVER_ERROR;
  return { kind: passing ? "transient" : "permanent" };
}

const backoff = (n: number) =>
  Math.min(RETRY.capMs, RETRY.baseMs * RETRY.factor ** (n - 1));

/**
 * Retries HTTP requests that share one rate limit: use one instance per server and account.
 * A limit pauses all of them together, for as long as the server asks or else with a growing backoff.
 * A request may run more than once, so only pass ones that are safe to repeat.
 */
export class HttpRetrier {
  private readonly opts: Required<RetryOptions>;
  private pause: { setAt: number; until: number; error: unknown } | undefined;
  /** Pauses since a request last got through; drives the backoff. */
  private pauses = 0;
  private canceller = new AbortController();

  constructor(opts: RetryOptions = {}) {
    this.opts = {
      classify: classifyHttpError,
      maxAttempts: RETRY.maxAttempts,
      maxWaitMs: RETRY.maxWaitMs,
      sleep: (ms, signal) => delay(ms, undefined, { signal }),
      random: Math.random,
      now: Date.now,
      ...opts,
    };
  }

  /**
   * How long the current pause still lasts.
   *
   * @returns Milliseconds; 0 when requests may run.
   */
  get pausedForMs(): number {
    return Math.max(0, (this.pause?.until ?? 0) - this.opts.now());
  }

  /**
   * Runs a request, retrying as its errors allow.
   *
   * @param request - Started again from scratch on each try.
   * @param limits - Overrides for this request only.
   * @param limits.maxWaitMs - Replaces the retrier's own limit on waiting.
   * @returns The first success. Rejects with the server's last error once it gives up.
   */
  async run<T>(
    request: () => Promise<T>,
    { maxWaitMs = this.opts.maxWaitMs } = {},
  ): Promise<T> {
    const { signal } = this.canceller;
    const deadline = this.opts.now() + maxWaitMs;
    for (let attempt = 1; ;) {
      await this.waitOutPause(deadline, signal);
      const startedAt = this.opts.now();
      try {
        const value = await request();
        if (!this.pause || startedAt > this.pause.setAt) this.pauses = 0;
        return value;
      } catch (err) {
        signal.throwIfAborted();
        if (this.pausedBy(err, startedAt)) continue;
        const wait = this.opts.random() * backoff(attempt);
        if (
          attempt++ >= this.opts.maxAttempts ||
          this.opts.now() + wait > deadline
        )
          throw err;
        await this.sleep(wait, signal);
      }
    }
  }

  /**
   * Rejects every waiting request, and any in flight that would have been retried. Later ones run normally.
   *
   * @param reason - What those requests reject with.
   */
  cancel(reason: Error): void {
    this.canceller.abort(reason);
    this.canceller = new AbortController();
    this.pause = undefined;
    this.pauses = 0;
  }

  /**
   * Pauses all requests when one was refused by a limit. Rethrows an error that no wait can fix.
   *
   * @param err - What the request threw.
   * @param startedAt - When that request was sent.
   * @returns False for a passing fault, which concerns only the one request.
   */
  private pausedBy(err: unknown, startedAt: number): boolean {
    const now = this.opts.now();
    const failure = this.opts.classify(err, now);
    if (failure.kind === "transient") return false;
    if (failure.kind === "permanent") throw err;
    const { waitMs = 0 } = failure;
    // Far-off limits (Gmail's sending cap lasts hours) fail now and don't hold up other requests.
    if (waitMs > this.opts.maxWaitMs) throw err;
    // Requests already in flight when the pause began report the same limit: only the first one escalates.
    const known =
      this.pause && startedAt <= this.pause.setAt ? this.pause : undefined;
    if (!known) this.pauses++;
    this.pause = {
      setAt: known?.setAt ?? now,
      until: Math.max(now + waitMs, known?.until ?? now + backoff(this.pauses)),
      error: err,
    };
    return true;
  }

  private async waitOutPause(
    deadline: number,
    signal: AbortSignal,
  ): Promise<void> {
    const { now, random } = this.opts;
    while (this.pause && this.pause.until > now()) {
      if (this.pause.until > deadline) throw this.pause.error;
      // Spread the restart, so the waiting requests don't all arrive at once.
      const spread = random() * RETRY.spreadMs;
      await this.sleep(this.pause.until - now() + spread, signal);
    }
  }

  private async sleep(ms: number, signal: AbortSignal): Promise<void> {
    try {
      await this.opts.sleep(ms, signal);
    } finally {
      signal.throwIfAborted(); // The caller's reason, not the timer's AbortError
    }
  }
}
