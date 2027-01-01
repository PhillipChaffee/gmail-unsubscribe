import { describe, expect, it, vi } from "vitest";
import {
  classifyHttpError,
  HttpRetrier,
  HttpStatusError,
  parseRetryAfter,
  type RetryOptions,
} from "../../server/util/httpRetry";
import { deferred } from "../support/values";
import { virtualClock } from "../support/virtualClock";

const httpErr = (status: number, headers: Record<string, string> = {}) =>
  new HttpStatusError(new Response(null, { status, headers }));
const limitedFor = (seconds: number) =>
  httpErr(429, { "Retry-After": String(seconds) });

const eventLoopTurn = () => new Promise((r) => setImmediate(r));

/**
 * A retrier on virtual time, without jitter.
 *
 * @param opts - Overrides for the retrier.
 * @returns The retrier, and a maker of requests that log when they ran and fail with the given errors in turn.
 */
function setup(opts: RetryOptions = {}) {
  const clock = virtualClock();
  const retrier = new HttpRetrier({ ...clock, random: () => 0, ...opts });
  const request = (...errors: Error[]) => {
    const ranAt: number[] = [];
    const run = () => {
      ranAt.push(clock.now());
      const err = errors.shift();
      return err ? Promise.reject(err) : Promise.resolve("ok");
    };
    return { ranAt, run };
  };
  return { clock, retrier, request };
}

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates, and ignores anything else", () => {
    const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
    expect(parseRetryAfter("120", now)).toBe(120_000);
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe("classifyHttpError", () => {
  const kind = (err: unknown) => classifyHttpError(err, 0).kind;

  it("separates limits, passing faults and lasting errors by status", () => {
    const unavailable = httpErr(503, { "Retry-After": "5" });
    expect([httpErr(429), unavailable].map(kind)).toEqual([
      "limited",
      "limited",
    ]);
    for (const status of [408, 500, 502, 503, 504])
      expect(kind(httpErr(status)), String(status)).toBe("transient");
    for (const status of [400, 401, 403, 404])
      expect(kind(httpErr(status)), String(status)).toBe("permanent");
  });

  it("separates dropped connections from hosts that don't exist", () => {
    const fetchFailed = (code: string) =>
      new TypeError("fetch failed", {
        cause: Object.assign(new Error(code), { code }),
      });
    expect(kind(fetchFailed("ECONNRESET"))).toBe("transient");
    expect(kind(fetchFailed("ENOTFOUND"))).toBe("permanent");
    expect(kind(new Error("a bug"))).toBe("permanent");
    expect(kind("not an error")).toBe("permanent");
  });
});

describe("HttpRetrier: limits", () => {
  it("waits as long as the server asks", async () => {
    const { retrier, request } = setup();
    const r = request(limitedFor(42));
    await expect(retrier.run(r.run)).resolves.toBe("ok");
    expect(r.ranAt).toEqual([0, 42_000]);
  });

  it("without a wait time, backs off 1, 2, 4... s until the limit lifts, past a full minute", async () => {
    const { retrier, request } = setup();
    const r = request(...Array.from({ length: 6 }, () => httpErr(429)));
    await expect(retrier.run(r.run)).resolves.toBe("ok");
    expect(r.ranAt).toEqual([0, 1000, 3000, 7000, 15_000, 31_000, 63_000]);
  });

  it("starts the backoff afresh once a request gets through", async () => {
    const { clock, retrier, request } = setup();
    await retrier.run(request(httpErr(429), httpErr(429)).run);
    const start = clock.now();
    const r = request(httpErr(429));
    await retrier.run(r.run);
    expect(r.ranAt).toEqual([start, start + 1000]);
  });

  it("gives up with the server's error when the wait would pass maxWaitMs", async () => {
    const { retrier, request } = setup({ maxWaitMs: 30_000 });
    const err = limitedFor(3600);
    const r = request(err);
    await expect(retrier.run(r.run)).rejects.toBe(err);
    expect(r.ranAt).toEqual([0]);
    // The far-off limit was that request's own problem.
    const other = request();
    await retrier.run(other.run);
    expect(other.ranAt).toEqual([0]);
  });

  it("gives up on a limit that never lifts", async () => {
    const { clock, retrier } = setup({ maxWaitMs: 30_000 });
    await expect(
      retrier.run(() => Promise.reject(httpErr(429))),
    ).rejects.toMatchObject({ status: 429 });
    expect(clock.now()).toBeLessThanOrEqual(30_000);
  });
});

describe("HttpRetrier: requests that share a limit", () => {
  it("reports how much longer a pause lasts", async () => {
    const { clock, retrier, request } = setup();
    expect(retrier.pausedForMs).toBe(0);
    const running = retrier.run(request(limitedFor(10)).run);
    await eventLoopTurn();
    expect(retrier.pausedForMs).toBe(10_000);
    await clock.sleep(4_000);
    await running;
    expect(retrier.pausedForMs).toBe(0);
  });

  it("one request's limit holds back the others", async () => {
    const { retrier, request } = setup();
    const second = request();
    const running = retrier.run(request(limitedFor(10)).run);
    await eventLoopTurn();
    await Promise.all([running, retrier.run(second.run)]);
    expect(second.ranAt).toEqual([10_000]);
  });

  it("requests refused together count as one limit, not as a growing backoff", async () => {
    const { clock, retrier } = setup();
    const starts: number[] = [];
    const refusedTwice = () => {
      let tries = 0;
      return async () => {
        starts.push(clock.now());
        await new Promise((r) => setTimeout(r, 20)); // Long enough for the whole burst to be in flight
        if (++tries <= 2) throw httpErr(429);
      };
    };
    await Promise.all(
      Array.from({ length: 20 }, () => retrier.run(refusedTwice())),
    );
    const burst = (at: number) => Array.from({ length: 20 }, () => at);
    expect(starts).toEqual([0, 1000, 3000].flatMap(burst));
  });
});

describe("HttpRetrier: other failures", () => {
  it("retries a passing fault up to maxAttempts with a random share of the backoff", async () => {
    const { retrier, request } = setup({ random: () => 0.5 });
    const errors = Array.from({ length: 5 }, () => httpErr(500));
    const last = errors[4];
    const r = request(...errors);
    await expect(retrier.run(r.run)).rejects.toBe(last);
    expect(r.ranAt).toEqual([0, 500, 1500, 3500, 7500]);
  });

  it("rethrows a lasting error at once", async () => {
    const { retrier, request } = setup();
    const err = httpErr(404);
    const r = request(err);
    await expect(retrier.run(r.run)).rejects.toBe(err);
    expect(r.ranAt).toEqual([0]);
  });
});

describe("HttpRetrier: cancel", () => {
  it("rejects waiting requests at once and leaves later ones alone", async () => {
    const retrier = new HttpRetrier();
    const request = vi.fn().mockRejectedValue(limitedFor(60));
    const waiting = retrier.run(request);
    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });
    const reason = new Error("signed out");
    retrier.cancel(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(request).toHaveBeenCalledTimes(1);
    await expect(retrier.run(() => Promise.resolve("ok"))).resolves.toBe("ok");
  });

  it("also stops a request that fails after it", async () => {
    const { retrier } = setup();
    const answer = deferred<never>();
    const request = vi.fn(() => answer.promise);
    const inFlight = retrier.run(request);
    await vi.waitFor(() => {
      expect(request).toHaveBeenCalled();
    });
    const reason = new Error("signed out");
    retrier.cancel(reason);
    answer.reject(httpErr(429));
    await expect(inFlight).rejects.toBe(reason);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
