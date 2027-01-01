import { Router } from "express";
import { SENDERS_BY_KIND, type Kind } from "./demoSenders";
import { fakeMessage, type FakeMessage } from "./gmail/fake";
import { HTTP_STATUS } from "./httpStatus";
import { postOneClick, type MethodOutcome } from "./unsub/methods";
import { checkOneClickUrl, type UrlCheck } from "./unsub/urlPolicy";

/** The oldest day a sender's messages spread back to, just inside the 30-day scan window. */
const OLDEST_DAY = 29;

const addressOf = (from: string) =>
  from.slice(from.lastIndexOf("<") + 1).replace(/>$/, "");
const domainOf = (from: string) => from.slice(from.lastIndexOf("@") + 1);

const ID_DIGITS = 2;
const padded = (n: number) => String(n).padStart(ID_DIGITS, "0");

/**
 * The List-Unsubscribe header that makes a sender of this kind take its intended route.
 *
 * @param kind - Decides which links the header offers.
 * @param message - What the links are built from.
 * @param message.base - Origin of the fake endpoints, without a trailing slash.
 * @param message.id - Ends up in the link, so each message gets its own.
 * @param message.domain - The sender's domain, used for its mailto and http links.
 * @returns A header value of one or two bracketed links.
 */
function listUnsubscribe(
  kind: Kind,
  message: { base: string; id: string; domain: string },
): string {
  const { base, id, domain } = message;
  const fake = (path: string) => `<${base}/__fake/unsub/${path}/${id}>`;
  const mailto = `<mailto:unsubscribe@${domain}?subject=unsubscribe>`;
  switch (kind) {
    case "ok":
    case "dkim-fail":
      return `${fake("ok")}, ${mailto}`;
    case "fail-mailto":
      return `${fake("fail")}, ${mailto}`;
    case "fail-manual":
      return fake("fail");
    case "redirect":
      return fake("redirect");
    case "mailto":
      return mailto;
    case "http":
      return `<http://email.${domain}/unsubscribe?id=${id}>`;
  }
}

/** Both carry a usable header, but neither is in the scan: Spam is excluded, and 45 days is outside the window. */
const UNSCANNED = [
  {
    id: "demo-spam",
    from: "Prize Desk <winner@prize-alerts.example>",
    subject: "Congratulations, you have been selected!",
    daysAgo: 2,
    labels: ["SPAM"],
  },
  {
    id: "demo-old",
    from: "Seasonal Sale Co <sale@seasonalsale.example>",
    subject: "Summer clearance ends tonight",
    daysAgo: 45,
  },
];

/**
 * A fictional mailbox (31 senders after scanning) that exercises every method, fallback and exclusion.
 *
 * @param opts - How to place the mailbox in time and on the network.
 * @param opts.now - The moment every message's age counts back from, in epoch ms.
 * @param opts.fakeBaseUrl - Origin the one-click links point at, from `demoBaseUrl`.
 * @returns The messages, including two that a scan must leave out.
 */
export function createDemoMailbox(opts: {
  now: number;
  fakeBaseUrl: string;
}): FakeMessage[] {
  const senders = SENDERS_BY_KIND.flatMap((group) =>
    group.senders.map((s) => ({ ...s, kind: group.kind })),
  );
  const messages = senders.flatMap((s, n) => {
    const address = addressOf(s.from);
    const domain = domainOf(address);
    const names = s.alsoAs ? [s.from, `${s.alsoAs} <${address}>`] : [s.from];
    const step = (OLDEST_DAY - s.newest) / s.count;
    return Array.from({ length: s.count }, (_, i) => {
      const id = `demo-${padded(n)}-${padded(i)}`;
      const spec = {
        id,
        from: names[i % names.length] ?? s.from,
        subject: s.subjects[i % s.subjects.length] ?? s.subjects[0],
        daysAgo: s.newest + i * step,
        listUnsubscribe: listUnsubscribe(s.kind, {
          base: opts.fakeBaseUrl,
          id,
          domain,
        }),
        oneClick: s.kind !== "mailto" && s.kind !== "http",
        dkim: s.kind === "dkim-fail" ? ("fail" as const) : ("pass" as const),
      };
      return fakeMessage(spec, opts.now);
    });
  });
  return [...messages, ...UNSCANNED.map((spec) => fakeMessage(spec, opts.now))];
}

/**
 * Mounted at /__fake in demo mode: stand-in one-click endpoints, some failing on purpose.
 *
 * @returns A router that answers 200, 500 or a redirect, by path.
 */
export function fakeEndpointsRouter(): Router {
  const router = Router();
  router.post("/unsub/ok/:id", (_req, res) => {
    res.sendStatus(HTTP_STATUS.OK);
  });
  router.post("/unsub/fail/:id", (_req, res) => {
    res.sendStatus(HTTP_STATUS.INTERNAL_SERVER_ERROR);
  });
  router.post("/unsub/redirect/:id", (_req, res) => {
    res.redirect(HTTP_STATUS.FOUND, "/");
  });
  return router;
}

/**
 * Base URL for the demo mailbox's one-click links. It is https because the scanner only treats https
 * links as one-click (§7.2). The fake endpoints themselves are served over plain http on the same port.
 *
 * @param port - Where the demo server listens.
 * @returns An origin without a trailing slash.
 */
export function demoBaseUrl(port: number): string {
  return `https://127.0.0.1:${String(port)}`;
}

/**
 * Demo one-click deps: the URL policy also allows the fake endpoints (§9), and a one-click POST to
 * `demoBaseUrl(port)/__fake/...` is delivered over http, where the endpoints actually listen.
 *
 * @param port - Where the demo server listens.
 * @returns Stand-ins for the real URL check and one-click POST.
 */
export function demoOneClick(port: number): {
  checkUrl: (url: string) => Promise<UrlCheck>;
  postOneClick: (url: string) => Promise<MethodOutcome>;
} {
  const httpsPrefix = `${demoBaseUrl(port)}/__fake/`;
  const httpPrefix = `http://127.0.0.1:${String(port)}/__fake/`;
  return {
    checkUrl: (url) =>
      checkOneClickUrl(url, { allowPrefixes: [httpsPrefix, httpPrefix] }),
    postOneClick: (url) =>
      postOneClick(
        url.startsWith(httpsPrefix)
          ? httpPrefix + url.slice(httpsPrefix.length)
          : url,
      ),
  };
}
