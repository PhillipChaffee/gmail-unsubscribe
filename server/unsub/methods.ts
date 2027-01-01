import { Agent, fetch } from "undici";
import {
  ONE_CLICK_MAX_WAIT_MS,
  ONE_CLICK_TIMEOUT_MS,
  USER_AGENT,
} from "../constants";
import { AuthExpiredError, type GmailClient } from "../gmail/types";
import { parseMailto } from "../scan/headers";
import {
  HttpRetrier,
  HttpStatusError,
  type RetryOptions,
} from "../util/httpRetry";
import { refusalReason } from "./refusalReason";
import { publicLookup } from "./urlPolicy";

export interface MethodOutcome {
  ok: boolean;
  detail: string;
}

// Node's own fetch can't be given a lookup, hence undici's.
const publicOnly = new Agent({ connect: { lookup: publicLookup } });

/**
 * Sends the RFC 8058 one-click POST. Redirects are not followed, so the checked URL is the one used.
 *
 * @param url - Must have passed checkOneClickUrl. Its host is checked again when connecting, but an IP
 *   literal is not.
 * @param opts - Overrides for tests.
 * @param opts.fetchImpl - undici's fetch when absent.
 * @param opts.timeoutMs - Covers one whole request; ONE_CLICK_TIMEOUT_MS when absent.
 * @param opts.retry - Only a "try later" answer is retried by default: after any other failure the next
 *   method is quicker.
 * @returns `ok` for any 2xx. Never rejects: failures are described in `detail`.
 */
export async function postOneClick(
  url: string,
  opts: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    retry?: RetryOptions;
  } = {},
): Promise<MethodOutcome> {
  const doFetch = opts.fetchImpl ?? fetch;
  const retrier = new HttpRetrier({
    maxAttempts: 1,
    maxWaitMs: ONE_CLICK_MAX_WAIT_MS,
    ...opts.retry,
  });
  try {
    const status = await retrier.run(async () => {
      const res = await doFetch(url, {
        method: "POST",
        // RFC 8058 prefers multipart/form-data but allows this, and many senders accept only this.
        body: "List-Unsubscribe=One-Click",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        redirect: "manual",
        credentials: "omit",
        dispatcher: publicOnly,
        signal: AbortSignal.timeout(opts.timeoutMs ?? ONE_CLICK_TIMEOUT_MS),
      });
      if (!res.ok) throw new HttpStatusError(res, await refusalReason(res));
      void res.body?.cancel().catch(() => {});
      return res.status;
    });
    return { ok: true, detail: `HTTP ${String(status)}` };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError")
    ) {
      return { ok: false, detail: "timed out" };
    }
    return { ok: false, detail: failureDetail(err) };
  }
}

/**
 * Every network failure rejects as "fetch failed"; the cause says which (ENOTFOUND, a TLS error...).
 *
 * @param err - Whatever fetch rejected with.
 * @returns The message, with the cause's code or message in parentheses when there is one.
 */
function failureDetail(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause as
    { code?: unknown; message?: unknown } | null | undefined;
  const why =
    typeof cause?.code === "string"
      ? cause.code
      : typeof cause?.message === "string"
        ? cause.message
        : "";
  return why ? `${err.message} (${why})` : err.message;
}

const ASCII_ONLY = /^\p{ASCII}*$/u;

/**
 * Builds a plain-text email in RFC 5322 form. Non-ASCII subjects become one RFC 2047 encoded word.
 *
 * @param msg - Values must be free of control characters, as parseMailto guarantees.
 * @param msg.to - One bare address.
 * @param msg.subject - Any Unicode text.
 * @param msg.body - Any Unicode text; sent as base64.
 * @returns The raw message for GmailClient.sendRaw.
 */
export function buildRfc822(msg: {
  to: string;
  subject: string;
  body: string;
}): string {
  const subject = ASCII_ONLY.test(msg.subject)
    ? msg.subject
    : `=?UTF-8?B?${Buffer.from(msg.subject, "utf8").toString("base64")}?=`;
  const headers = [
    `To: ${msg.to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  return `${headers.join("\r\n")}\r\n\r\n${Buffer.from(msg.body, "utf8").toString("base64")}`;
}

/**
 * Sends the unsubscribe email a `mailto:` target asks for, from the signed-in user's account.
 *
 * @param gmail - The client to send with.
 * @param mailto - Sender-controlled; refused unless it names exactly one plain address.
 * @returns `ok: false` with the reason when refused or not sent. Only AuthExpiredError rejects.
 */
export async function sendMailto(
  gmail: GmailClient,
  mailto: string,
): Promise<MethodOutcome> {
  const parsed = parseMailto(mailto);
  if (!parsed) return { ok: false, detail: "invalid mailto" };
  try {
    await gmail.sendRaw(buildRfc822(parsed));
    return { ok: true, detail: `sent email to ${parsed.to}` };
  } catch (err) {
    if (err instanceof AuthExpiredError) throw err;
    return {
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
