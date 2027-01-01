import { beforeEach, describe, expect, it, vi } from "vitest";
import { unsubscribeSender } from "../../server/unsub/runner";
import {
  ONE_CLICK,
  outcome,
  RunnerFixture,
  SENDER,
  sub,
  WEB,
} from "./runner.fixture";

let t: RunnerFixture;
beforeEach(async () => {
  t = await RunnerFixture.open();
});

describe("unsubscribeSender: cleanup", () => {
  it("cleanup archive removes INBOX from all-time messages of sender only", async () => {
    t.seedSenderMail();
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "archive",
      t.makeDeps(),
    );

    expect(r.outcome).toBe("unsubscribed");
    expect(r.cleanup).toEqual({ mode: "archive", ok: true, count: 3 });
    expect(t.labelsOf("a")).toEqual([]);
    expect(t.labelsOf("b")).toEqual([]);
    expect(t.labelsOf("c")).toEqual(["CATEGORY_PROMOTIONS"]);
    expect(t.labelsOf("x")).toEqual(["INBOX"]);
  });

  it("cleanup trash adds TRASH; result.cleanup.count equals message count", async () => {
    t.seedSenderMail();
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps(),
    );

    expect(r.cleanup).toEqual({ mode: "trash", ok: true, count: 3 });
    for (const id of ["a", "b", "c"]) expect(t.labelsOf(id)).toContain("TRASH");
    expect(t.labelsOf("x")).toEqual(["INBOX"]);
  });

  it("leave does not touch the mailbox", async () => {
    t.seedSenderMail();
    const listSpy = vi.spyOn(t.gmail, "listMessageIds");
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "leave",
      t.makeDeps(),
    );

    expect(r.cleanup).toBeUndefined();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it("searches Gmail with from:(<sender>)", async () => {
    const listSpy = vi.spyOn(t.gmail, "listMessageIds");
    await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "archive",
      t.makeDeps(),
    );
    expect(listSpy).toHaveBeenCalledWith("from:(news@shop.com)");
  });
});

describe("unsubscribeSender: cleanup and outcome", () => {
  it("cleanup failure is reported but outcome stays unsubscribed", async () => {
    t.seedSenderMail();
    t.gmail.failNext = { method: "trash", error: new Error("quota exceeded") };
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps(),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "unsubscribed",
      methodUsed: "one-click",
      detail: "HTTP 200",
      cleanup: { mode: "trash", ok: false, error: "quota exceeded" },
    });
    expect(t.history.get(SENDER)).toMatchObject({ outcome: "unsubscribed" });
    expect(t.labelsOf("a")).toEqual(["INBOX"]);
  });

  it("failed sender is not cleaned up", async () => {
    t.seedSenderMail();
    const listSpy = vi.spyOn(t.gmail, "listMessageIds");
    const r = await unsubscribeSender(
      sub(SENDER, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps({ postOneClick: vi.fn(outcome("HTTP 404", false)) }),
    );

    expect(r).toEqual({
      sender: SENDER,
      outcome: "failed",
      detail: "one-click: HTTP 404",
    });
    expect(listSpy).not.toHaveBeenCalled();
    for (const id of ["a", "b", "c", "x"])
      expect(t.labelsOf(id)).not.toContain("TRASH");
  });

  it("manual sender is cleaned up", async () => {
    t.seedSenderMail();
    const r = await unsubscribeSender(
      sub(SENDER, { webUrl: WEB }),
      "archive",
      t.makeDeps(),
    );

    expect(r.outcome).toBe("manual");
    expect(r.cleanup).toEqual({ mode: "archive", ok: true, count: 3 });
    expect(t.labelsOf("a")).toEqual([]);
    expect(t.labelsOf("x")).toEqual(["INBOX"]);
  });
});

describe("unsubscribeSender: cleanup search safety", () => {
  it("plain addresses (subdomains, hyphens, plus tags) are searched as-is", async () => {
    const listSpy = vi.spyOn(t.gmail, "listMessageIds");
    for (const sender of [
      "news+deals@mail.shop-online.co.uk",
      "a@b.co",
      "first.last_1@x-1.io",
    ]) {
      const r = await unsubscribeSender(
        sub(sender, { oneClickUrl: ONE_CLICK }),
        "archive",
        t.makeDeps(),
      );
      expect(r.cleanup).toEqual({ mode: "archive", ok: true, count: 0 });
      expect(listSpy).toHaveBeenLastCalledWith(`from:(${sender})`);
    }
  });

  it("a sender address outside the plain-address pattern is not cleaned up", async () => {
    t.seedSenderMail();
    const listSpy = vi.spyOn(t.gmail, "listMessageIds");
    const searchChanging = [
      "-news@shop.com",
      "news@shop.com)OR(from:other.com",
      "news{a}@shop.com",
      "in:inbox@shop.com",
    ];
    const badDomainLabel = [
      "news@-shop.com",
      "news@shop-.com",
      "news@mail.-shop.com",
    ];
    for (const sender of [...searchChanging, ...badDomainLabel]) {
      const r = await unsubscribeSender(
        sub(sender, { oneClickUrl: ONE_CLICK }),
        "trash",
        t.makeDeps(),
      );
      expect(r.outcome).toBe("unsubscribed");
      expect(r.cleanup).toEqual({
        mode: "trash",
        ok: false,
        error: "sender address can't be searched safely",
      });
    }
    expect(listSpy).not.toHaveBeenCalled();
    for (const id of ["a", "b", "c", "x"])
      expect(t.labelsOf(id)).not.toContain("TRASH");
  });
});
