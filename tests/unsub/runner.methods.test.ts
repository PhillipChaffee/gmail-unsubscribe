import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthExpiredError } from "../../server/gmail/types";
import { unsubscribeSender } from "../../server/unsub/runner";
import type { UrlCheck } from "../../server/unsub/urlPolicy";
import {
  allowAll,
  MAILTO,
  NOW,
  ONE_CLICK,
  outcome,
  RunnerFixture,
  SENDER,
  sub,
  WEB,
} from "./runner.fixture";

const PRIVATE_URL = "https://10.0.0.1/u";
const CRASH = "resolver crashed";

let t: RunnerFixture;
beforeEach(async () => {
  t = await RunnerFixture.open();
});

describe("unsubscribeSender: method chain", () => {
  it("one-click success → unsubscribed, methodUsed one-click, history unsubscribed", async () => {
    const checkUrl = vi.fn(allowAll);
    const postOneClick = vi.fn(outcome("HTTP 200", true));
    const r = await unsubscribeSender(
      sub(SENDER, {
        oneClickUrl: ONE_CLICK,
        mailto: MAILTO,
        webUrl: ONE_CLICK,
      }),
      "leave",
      t.makeDeps({ checkUrl, postOneClick }),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "unsubscribed",
      methodUsed: "one-click",
      detail: "HTTP 200",
    });
    expect(checkUrl).toHaveBeenCalledWith(ONE_CLICK);
    expect(postOneClick).toHaveBeenCalledWith(ONE_CLICK);
    expect(t.gmail.sent).toEqual([]);
    expect(t.history.get(SENDER)).toEqual({
      outcome: "unsubscribed",
      method: "one-click",
      at: NOW,
      detail: "HTTP 200",
    });
  });

  it("one-click HTTP 500 falls back to mailto → unsubscribed via mailto, detail mentions both", async () => {
    const r = await unsubscribeSender(
      sub(SENDER, {
        oneClickUrl: ONE_CLICK,
        mailto: MAILTO,
        webUrl: ONE_CLICK,
      }),
      "leave",
      t.makeDeps({ postOneClick: vi.fn(outcome("HTTP 500", false)) }),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "unsubscribed",
      methodUsed: "mailto",
      detail: "one-click: HTTP 500; sent email to unsub@shop.com",
    });
    expect(t.gmail.sent).toHaveLength(1);
    expect(t.gmail.sent[0]).toContain("To: unsub@shop.com\r\n");
    expect(t.history.get(SENDER)).toEqual({
      outcome: "unsubscribed",
      method: "mailto",
      at: NOW,
      detail: r.detail,
    });
  });
});

describe("unsubscribeSender: a manual link that is the one-click address", () => {
  it("says what to do when Open leads to the address that just refused the one-click", async () => {
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK, webUrl: ONE_CLICK }),
      "leave",
      t.makeDeps({ postOneClick: vi.fn(outcome("HTTP 405", false)) }),
    );
    const detail =
      "one-click: HTTP 405. If Open shows an error, use the unsubscribe link inside the email";
    expect(r).toMatchObject({
      outcome: "manual",
      manualUrl: ONE_CLICK,
      detail,
    });
    expect(t.history.get(SENDER)).toMatchObject({
      outcome: "manual-pending",
      detail,
    });
  });
});

describe("unsubscribeSender: fallbacks", () => {
  it("policy rejection skips POST and falls back", async () => {
    const checkUrl = vi.fn((): Promise<UrlCheck> =>
      Promise.resolve({ ok: false, reason: "private address" }),
    );
    const postOneClick = vi.fn(outcome("HTTP 200", true));
    const r = await unsubscribeSender(
      sub(SENDER, {
        oneClickUrl: PRIVATE_URL,
        mailto: MAILTO,
        webUrl: PRIVATE_URL,
      }),
      "leave",
      t.makeDeps({ checkUrl, postOneClick }),
    );

    expect(checkUrl).toHaveBeenCalledWith(PRIVATE_URL);
    expect(postOneClick).not.toHaveBeenCalled();
    expect(r).toMatchObject({ outcome: "unsubscribed", methodUsed: "mailto" });
    expect(r.detail).toBe(
      "one-click: blocked (private address); sent email to unsub@shop.com",
    );
    expect(t.gmail.sent).toHaveLength(1);
  });

  it("one-click and mailto fail, webUrl present → manual with manualUrl, history manual-pending", async () => {
    const r = await unsubscribeSender(
      sub(SENDER, {
        oneClickUrl: ONE_CLICK,
        mailto: "mailto:not-an-address",
        webUrl: WEB,
      }),
      "leave",
      t.makeDeps({ postOneClick: vi.fn(outcome("HTTP 500", false)) }),
    );

    const detail = "one-click: HTTP 500; email: invalid mailto";
    expect(r).toEqual({
      sender: SENDER,
      outcome: "manual",
      methodUsed: "manual",
      detail,
      manualUrl: WEB,
    });
    expect(t.gmail.sent).toEqual([]);
    expect(t.history.get(SENDER)).toEqual({
      outcome: "manual-pending",
      method: "manual",
      at: NOW,
      detail,
      manualUrl: WEB,
    });
  });
});

describe("unsubscribeSender: no automatic method", () => {
  it("nothing works and no webUrl → failed, history failed", async () => {
    t.gmail.failNext = { method: "sendRaw", error: new Error("send failed") };
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK, mailto: MAILTO }),
      "leave",
      t.makeDeps({ postOneClick: vi.fn(outcome("timed out", false)) }),
    );

    const detail = "one-click: timed out; email: send failed";
    expect(r).toEqual({ sender: SENDER, outcome: "failed", detail });
    expect(t.history.get(SENDER)).toEqual({
      outcome: "failed",
      at: NOW,
      detail,
    });
  });

  it("link-only sender → manual without any automatic attempt", async () => {
    const checkUrl = vi.fn(allowAll);
    const postOneClick = vi.fn(outcome("HTTP 200", true));
    const r = await unsubscribeSender(
      sub(SENDER, { webUrl: "http://shop.com/u" }),
      "leave",
      t.makeDeps({ checkUrl, postOneClick }),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "manual",
      methodUsed: "manual",
      detail: "no automatic unsubscribe method",
      manualUrl: "http://shop.com/u",
    });
    expect(checkUrl).not.toHaveBeenCalled();
    expect(postOneClick).not.toHaveBeenCalled();
    expect(t.gmail.sent).toEqual([]);
  });
});

describe("unsubscribeSender: exceptions", () => {
  it("an unexpected exception becomes failed with its message and is recorded in history", async () => {
    const checkUrl = vi.fn((): Promise<UrlCheck> =>
      Promise.reject(new Error(CRASH)),
    );
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK, mailto: MAILTO }),
      "trash",
      t.makeDeps({ checkUrl }),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "failed",
      detail: CRASH,
    });
    expect(t.history.get(SENDER)).toEqual({
      outcome: "failed",
      at: NOW,
      detail: CRASH,
    });
  });

  it("a history file that can't be written makes the sender fail, whatever was thrown", async () => {
    const set = vi.fn().mockRejectedValue("disk full");
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps({ history: { set } }),
    );
    expect(r).toEqual({
      sender: SENDER,
      outcome: "failed",
      detail: "disk full",
    });
  });

  it("AuthExpiredError from mailto propagates out of unsubscribeSender", async () => {
    t.gmail.failNext = { method: "sendRaw", error: new AuthExpiredError() };
    await expect(
      unsubscribeSender(sub(SENDER, { mailto: MAILTO }), "leave", t.makeDeps()),
    ).rejects.toBeInstanceOf(AuthExpiredError);
    expect(t.history.get(SENDER)).toBeUndefined();
  });
});
