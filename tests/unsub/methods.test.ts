import http from "node:http";
import type { AddressInfo } from "node:net";
import { Response } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeGmailClient } from "../../server/gmail/fake";
import {
  buildRfc822,
  postOneClick,
  sendMailto,
} from "../../server/unsub/methods";
import { virtualClock } from "../support/virtualClock";

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let server: http.Server | undefined;
afterEach(async () => {
  await stop();
});

/** Closes the running server, if any, so its port refuses connections. */
async function stop(): Promise<void> {
  const running = server;
  server = undefined;
  if (!running) return;
  running.closeAllConnections();
  await new Promise((resolve) => running.close(resolve));
}

/**
 * Starts a local HTTP server that records what it receives.
 *
 * @param handler - Called once the whole request body has arrived.
 * @returns The base URL and the requests seen so far.
 */
async function start(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    seen: Seen,
  ) => void,
) {
  const requests: Seen[] = [];
  const started = http.createServer((req, res) => {
    const seen: Seen = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: "",
    };
    requests.push(seen);
    req.on("data", (c: Buffer) => {
      seen.body += c.toString();
    });
    req.on("end", () => {
      handler(req, res, seen);
    });
  });
  server = started;
  await new Promise<void>((r) => started.listen(0, "127.0.0.1", r));
  const { port } = started.address() as AddressInfo;
  const base = `http://127.0.0.1:${String(port)}`;
  return { base, requests };
}

const SOME_URL = "https://x.example/";
const failWith = (error: Error) => (): Promise<Response> =>
  Promise.reject(error);

describe("postOneClick", () => {
  it("sends RFC 8058's form body with a UA", async () => {
    const { base, requests } = await start((_req, res) =>
      res.writeHead(200).end("ok"),
    );
    const out = await postOneClick(`${base}/u`);
    expect(out).toEqual({ ok: true, detail: "HTTP 200" });
    expect(requests).toHaveLength(1);
    const r = requests[0];
    expect(r?.method).toBe("POST");
    expect(r?.headers["content-type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(r?.body).toBe("List-Unsubscribe=One-Click");
    expect(r?.headers["user-agent"]).toBe("gmail-bulk-unsubscribe/1.0");
  });

  it("a redirect is not followed and confirms nothing", async () => {
    const { base, requests } = await start((_req, res) =>
      res.writeHead(302, { Location: `${base}/elsewhere` }).end(),
    );
    const out = await postOneClick(`${base}/u`);
    expect(out).toEqual({
      ok: false,
      detail: "HTTP 302: redirect, not confirmed",
    });
    expect(requests.map((r) => r.url)).toEqual(["/u"]);
  });

  it("500 gives ok:false HTTP 500", async () => {
    const { base } = await start((_req, res) => res.writeHead(500).end());
    expect(await postOneClick(`${base}/u`)).toEqual({
      ok: false,
      detail: "HTTP 500",
    });
  });

  it("timeout gives ok:false timed out", async () => {
    const { base } = await start(() => {});
    expect(await postOneClick(`${base}/u`, { timeoutMs: 200 })).toEqual({
      ok: false,
      detail: "timed out",
    });
  });
});

describe("postOneClick: refusals", () => {
  it("passes on the server's reason", async () => {
    const { base } = await start((_req, res) =>
      res.writeHead(428, { "Content-Type": "text/plain" }).end("Confirm first"),
    );
    expect(await postOneClick(`${base}/u`)).toEqual({
      ok: false,
      detail: "HTTP 428: Confirm first",
    });
  });

  it("429 with a short Retry-After waits that long and tries again", async () => {
    const clock = virtualClock();
    const seenAt: number[] = [];
    const { base } = await start((_req, res) => {
      seenAt.push(clock.now());
      if (seenAt.length === 1) res.writeHead(429, { "Retry-After": "7" }).end();
      else res.writeHead(200).end();
    });
    const retry = { ...clock, random: () => 0 };
    expect(await postOneClick(`${base}/u`, { retry })).toEqual({
      ok: true,
      detail: "HTTP 200",
    });
    expect(seenAt).toEqual([0, 7000]);
  });

  it("429 with a long Retry-After gives up at once, so the next method can run", async () => {
    const { base, requests } = await start((_req, res) =>
      res.writeHead(429, { "Retry-After": "3600" }).end(),
    );
    expect(await postOneClick(`${base}/u`)).toEqual({
      ok: false,
      detail: "HTTP 429",
    });
    expect(requests).toHaveLength(1);
  });
});

describe("postOneClick: private addresses", () => {
  it("a host that resolves to a private address at connect time gets no request", async () => {
    const { base, requests } = await start((_req, res) => res.end());
    const { port } = new URL(base);
    expect(await postOneClick(`http://localhost:${port}/u`)).toEqual({
      ok: false,
      detail: "fetch failed (private address)",
    });
    expect(requests).toEqual([]);
  });
});

describe("postOneClick: failed lookups", () => {
  it("a host that doesn't resolve is reported with its code", async () => {
    expect(await postOneClick("http://nope.invalid/u")).toEqual({
      ok: false,
      detail: expect.stringMatching(
        /^fetch failed \((ENOTFOUND|EAI_AGAIN)\)$/,
      ) as string,
    });
  });
});

describe("postOneClick: network failures", () => {
  it("other errors give ok:false with the message", async () => {
    const fetchImpl = failWith(new Error("boom"));
    expect(await postOneClick(SOME_URL, { fetchImpl })).toEqual({
      ok: false,
      detail: "boom",
    });
  });

  it("a network failure names its cause instead of the bare 'fetch failed'", async () => {
    const fetchFailed = (cause: unknown) =>
      failWith(new TypeError("fetch failed", { cause }));
    const dns = Object.assign(new Error("getaddrinfo ENOTFOUND x.example"), {
      code: "ENOTFOUND",
    });
    expect(
      await postOneClick(SOME_URL, { fetchImpl: fetchFailed(dns) }),
    ).toEqual({ ok: false, detail: "fetch failed (ENOTFOUND)" });
    const tls = new Error("unable to verify the first certificate");
    expect(
      await postOneClick(SOME_URL, { fetchImpl: fetchFailed(tls) }),
    ).toEqual({
      ok: false,
      detail: "fetch failed (unable to verify the first certificate)",
    });
    expect(
      await postOneClick(SOME_URL, {
        fetchImpl: fetchFailed(undefined),
      }),
    ).toEqual({ ok: false, detail: "fetch failed" });
  });

  it("a real connection refusal is reported with its code", async () => {
    const { base } = await start((_req, res) => res.end());
    const port = new URL(base).port;
    await stop();
    expect(await postOneClick(`http://127.0.0.1:${port}/u`)).toEqual({
      ok: false,
      detail: "fetch failed (ECONNREFUSED)",
    });
  });
});

describe("postOneClick: unusual fetch results", () => {
  it("a rejection that is not an Error is reported as text", async () => {
    const fetchImpl = vi.fn().mockRejectedValue("gone");
    expect(await postOneClick(SOME_URL, { fetchImpl })).toEqual({
      ok: false,
      detail: "gone",
    });
  });

  it("a response body that can't be discarded doesn't change the outcome", async () => {
    const res = new Response("ok", { status: 202 });
    res.body?.getReader(); // A locked stream refuses cancel()
    const fetchImpl = vi.fn().mockResolvedValue(res);
    expect(await postOneClick(SOME_URL, { fetchImpl })).toEqual({
      ok: true,
      detail: "HTTP 202",
    });
  });
});

describe("buildRfc822", () => {
  it("encodes non-ASCII subject as =?UTF-8?B?...?= and base64 body; lines joined by CRLF", () => {
    const raw = buildRfc822({
      to: "u@x.com",
      subject: "Désabonner",
      body: "héllo",
    });
    const [head, body] = raw.split("\r\n\r\n");
    expect(head?.split("\r\n")).toEqual([
      "To: u@x.com",
      `Subject: =?UTF-8?B?${Buffer.from("Désabonner", "utf8").toString("base64")}?=`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
    ]);
    expect(body).toBe(Buffer.from("héllo", "utf8").toString("base64"));
  });

  it("leaves ASCII subject as-is", () => {
    expect(
      buildRfc822({ to: "u@x.com", subject: "unsubscribe", body: "x" }),
    ).toContain("\r\nSubject: unsubscribe\r\n");
  });
});

describe("sendMailto", () => {
  it("sends via gmail.sendRaw", async () => {
    const gmail = new FakeGmailClient();
    const out = await sendMailto(gmail, "mailto:u@x.com?subject=bye");
    expect(out).toEqual({ ok: true, detail: "sent email to u@x.com" });
    expect(gmail.sent).toHaveLength(1);
    expect(gmail.sent[0]).toContain("To: u@x.com");
  });

  it("invalid mailto gives ok:false and nothing sent", async () => {
    const gmail = new FakeGmailClient();
    expect(
      await sendMailto(gmail, "mailto:u@x.com?subject=a%0D%0ABcc:evil@x.com"),
    ).toEqual({ ok: false, detail: "invalid mailto" });
    expect(gmail.sent).toHaveLength(0);
  });
});
