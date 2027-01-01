import http from "node:http";
import { text } from "node:stream/consumers";
import { listen } from "./server";

const WINDOW_MS = 60_000;
/** Quota units per user and minute: https://developers.google.com/workspace/gmail/api/reference/quota */
const LIMIT = 6_000;
const COST = { batchModify: 50, list: 5, get: 20 };
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;

const message =
  "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:1'.";
const REFUSAL = {
  error: {
    code: HTTP_FORBIDDEN,
    message,
    errors: [{ message, domain: "usageLimits", reason: "rateLimitExceeded" }],
  },
};

/**
 * What a call costs.
 *
 * @param path - The request's path; only the calls that the tests make are known.
 * @returns Quota units.
 */
function costOf(path: string): number {
  if (path.endsWith("/batchModify")) return COST.batchModify;
  return path.endsWith("/messages") ? COST.list : COST.get;
}

/**
 * A Gmail API stand-in that enforces the real per-minute user quota and refuses like Gmail does: 403, no Retry-After.
 *
 * @param now - The clock that the one-minute windows follow.
 * @returns The address for `gmailApi`, and what the server saw.
 */
export async function startQuotaServer(now: () => number) {
  let windowStart = now();
  let used = 0;
  const stats = { refused: 0, archived: [] as string[] };
  const answer = (path: string, body: string): [number, object] => {
    if (now() - windowStart >= WINDOW_MS) {
      windowStart = now();
      used = 0;
    }
    if (used + costOf(path) > LIMIT) {
      stats.refused++;
      return [HTTP_FORBIDDEN, REFUSAL];
    }
    used += costOf(path);
    if (path.endsWith("/batchModify"))
      stats.archived.push(...(JSON.parse(body) as { ids: string[] }).ids);
    return [HTTP_OK, { id: path.split("/").at(-1), internalDate: "1" }];
  };
  const server = http.createServer((req, res) => {
    void text(req).then((body) => {
      const { pathname } = new URL(req.url ?? "/", "http://x");
      const [status, data] = answer(pathname, body);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    });
  });
  const port = await listen(server);
  return { stats, rootUrl: `http://127.0.0.1:${String(port)}/` };
}
