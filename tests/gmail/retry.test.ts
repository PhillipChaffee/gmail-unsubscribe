import { describe, expect, it } from "vitest";
import { classifyGmailError, isAuthError } from "../../server/gmail/retry";

const NOW = Date.parse("2026-11-03T12:00:00Z");
const statusErr = (status: number, extra: object = {}) =>
  Object.assign(new Error(`HTTP ${String(status)}`), { status, ...extra });

/**
 * An error as gaxios throws it, with Google's error object in the response body.
 *
 * @param status - The response's status.
 * @param error - Google's error object.
 * @param headers - The response's headers.
 * @returns What a Gmail call would reject with.
 */
const apiErr = (
  status: number,
  error: object,
  headers: Record<string, string> = {},
) =>
  statusErr(status, {
    response: { status, headers: new Headers(headers), data: { error } },
  });

const classify = (err: unknown) => classifyGmailError(err, NOW);
const LIMITED = { kind: "limited" };
const PERMANENT = { kind: "permanent" };

describe("classifyGmailError", () => {
  it("reads a 403 as a limit when its reason says so, wherever the reason is", () => {
    for (const err of [
      statusErr(403, { errors: [{ reason: "rateLimitExceeded" }] }),
      apiErr(403, { errors: [{ reason: "userRateLimitExceeded" }] }),
      apiErr(403, { details: [{ reason: "RATE_LIMIT_EXCEEDED" }] }),
    ])
      expect(classify(err)).toEqual(LIMITED);
  });

  it("doesn't wait for any other 403", () => {
    for (const err of [
      apiErr(403, { errors: [{ reason: "insufficientPermissions" }] }),
      apiErr(403, { errors: [{ reason: "dailyLimitExceeded" }] }),
      statusErr(403),
    ])
      expect(classify(err)).toEqual(PERMANENT);
  });

  it("waits until the time Gmail puts in the message", () => {
    for (const text of ["Retry after", "Retry after:"]) {
      const message = `User-rate limit exceeded.  ${text} 2026-11-03T12:00:30.500Z`;
      expect(classify(apiErr(429, { message }))).toEqual({
        ...LIMITED,
        waitMs: 30_500,
      });
    }
  });

  it("waits for RetryInfo's delay, and for the longest wait when there are several", () => {
    const error = {
      details: [{ reason: "RATE_LIMIT_EXCEEDED" }, { retryDelay: "12.5s" }],
    };
    expect(classify(apiErr(429, error))).toEqual({
      ...LIMITED,
      waitMs: 12_500,
    });
    expect(classify(apiErr(429, error, { "Retry-After": "20" }))).toEqual({
      ...LIMITED,
      waitMs: 20_000,
    });
  });

  it("does not wait for limits that last for hours", () => {
    const perDay = {
      message: "Quota exceeded for limit 'Queries per day'",
      errors: [{ reason: "rateLimitExceeded" }],
    };
    expect(classify(apiErr(403, perDay))).toEqual(PERMANENT);
    const sending = { message: "User-rate limit exceeded (Mail sending)" };
    expect(classify(apiErr(429, sending))).toEqual(PERMANENT);
  });
});

describe("isAuthError", () => {
  it("detects 401 and invalid_grant", () => {
    expect(isAuthError(statusErr(401))).toBe(true);
    expect(isAuthError({ response: { status: 401 } })).toBe(true);
    expect(
      isAuthError({ response: { data: { error: "invalid_grant" } } }),
    ).toBe(true);
    expect(
      isAuthError(
        new Error("invalid_grant: Token has been expired or revoked."),
      ),
    ).toBe(true);
  });

  it("is false for anything else", () => {
    expect(isAuthError(statusErr(500))).toBe(false);
    expect(isAuthError(null)).toBe(false);
  });
});
