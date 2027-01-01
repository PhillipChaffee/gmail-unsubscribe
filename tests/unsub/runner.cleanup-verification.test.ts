import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthExpiredError } from "../../server/gmail/types";
import { unsubscribeSender } from "../../server/unsub/runner";
import { NOW, ONE_CLICK, RunnerFixture, SENDER, sub } from "./runner.fixture";

let t: RunnerFixture;
beforeEach(async () => {
  t = await RunnerFixture.open();
});

const ACME = "deals@acme.com";
const seedAcme = () => {
  t.seed(
    { id: "d1", from: "Deals <deals@acme.com>", daysAgo: 1 },
    { id: "d2", from: "deals@acme.com", daysAgo: 50 },
    { id: "d3", from: "Deals <DEALS@acme.com>", daysAgo: 200 },
    { id: "l1", from: "Hot Deals <hotdeals@acme.com>", daysAgo: 1 },
  );
};
/** The from: search also returns the lookalike, as Gmail's substring-ish matching can. */
const searchIncludesLookalike = () => {
  const real = t.gmail.listMessageIds.bind(t.gmail);
  vi.spyOn(t.gmail, "listMessageIds").mockImplementation(async (q) => [
    ...(await real(q)),
    "l1",
  ]);
};

describe("unsubscribeSender: cleanup checks each hit's sender", () => {
  it("cleanup skips lookalike messages returned by the from: search", async () => {
    seedAcme();
    searchIncludesLookalike();
    const r = await unsubscribeSender(
      sub(ACME, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps(),
    );

    expect(r.cleanup).toEqual({ mode: "trash", ok: true, count: 3 });
    for (const id of ["d1", "d2", "d3"])
      expect(t.labelsOf(id)).toContain("TRASH");
    expect(t.labelsOf("l1")).toEqual(["INBOX"]);
  });

  it("archive path also verifies sender", async () => {
    seedAcme();
    searchIncludesLookalike();
    const r = await unsubscribeSender(
      sub(ACME, { oneClickUrl: ONE_CLICK }),
      "archive",
      t.makeDeps(),
    );

    expect(r.cleanup).toEqual({ mode: "archive", ok: true, count: 3 });
    for (const id of ["d1", "d2", "d3"]) expect(t.labelsOf(id)).toEqual([]);
    expect(t.labelsOf("l1")).toEqual(["INBOX"]);
  });
});

describe("unsubscribeSender: cleanup with unreadable messages", () => {
  it("cleanup leaves unverifiable messages in place and reports them", async () => {
    seedAcme();
    t.gmail.failMetadataFor.add("d2");
    const r = await unsubscribeSender(
      sub(ACME, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps(),
    );

    expect(r.outcome).toBe("unsubscribed");
    expect(r.cleanup).toEqual({
      mode: "trash",
      ok: false,
      count: 2,
      error: "1 emails couldn't be checked and were left in place",
    });
    expect(t.labelsOf("d2")).toEqual(["INBOX"]);
    expect(t.labelsOf("d1")).toContain("TRASH");
    expect(t.labelsOf("d3")).toContain("TRASH");
  });

  it("no verified messages means neither archive nor trash is called", async () => {
    seedAcme();
    searchIncludesLookalike();
    for (const id of ["d1", "d2", "d3"]) t.gmail.failMetadataFor.add(id);
    const archive = vi.spyOn(t.gmail, "archive");
    const trash = vi.spyOn(t.gmail, "trash");
    const r = await unsubscribeSender(
      sub(ACME, { oneClickUrl: ONE_CLICK }),
      "trash",
      t.makeDeps(),
    );

    expect(archive).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
    expect(r.cleanup).toEqual({
      mode: "trash",
      ok: false,
      count: 0,
      error: "3 emails couldn't be checked and were left in place",
    });
  });
});

describe("unsubscribeSender: sign-in expires during cleanup", () => {
  it("AuthExpiredError during verification aborts the sender", async () => {
    seedAcme();
    t.gmail.failNext = {
      method: "getMessageMetadata",
      error: new AuthExpiredError(),
    };
    const trash = vi.spyOn(t.gmail, "trash");
    await expect(
      unsubscribeSender(
        sub(ACME, { oneClickUrl: ONE_CLICK }),
        "trash",
        t.makeDeps(),
      ),
    ).rejects.toBeInstanceOf(AuthExpiredError);
    expect(trash).not.toHaveBeenCalled();
  });

  it("verification stops fetching metadata after the first AuthExpiredError", async () => {
    t.seed(
      ...Array.from({ length: 30 }, (_, i) => ({
        id: `n${String(i)}`,
        from: "Shop <news@shop.com>",
        daysAgo: i + 1,
      })),
    );
    const metadata = vi
      .spyOn(t.gmail, "getMessageMetadata")
      .mockRejectedValue(new AuthExpiredError());
    await expect(
      unsubscribeSender(
        sub(SENDER, { oneClickUrl: ONE_CLICK }),
        "trash",
        t.makeDeps(),
      ),
    ).rejects.toBeInstanceOf(AuthExpiredError);
    // Only the requests already in flight (one per worker) were made; the other 22 never started.
    expect(metadata.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("AuthExpiredError during cleanup propagates after history was written", async () => {
    t.seedSenderMail();
    t.gmail.failNext = { method: "archive", error: new AuthExpiredError() };
    await expect(
      unsubscribeSender(
        sub(SENDER, { oneClickUrl: ONE_CLICK }),
        "archive",
        t.makeDeps(),
      ),
    ).rejects.toBeInstanceOf(AuthExpiredError);
    expect(t.history.get(SENDER)).toEqual({
      outcome: "unsubscribed",
      method: "one-click",
      at: NOW,
      detail: "HTTP 200",
    });
  });
});
