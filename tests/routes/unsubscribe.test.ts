import request from "supertest";
import { describe, expect, it } from "vitest";
import type { MethodOutcome } from "../../server/unsub/methods";
import {
  BLOG_SENDER,
  HOST,
  jobIdOf,
  LINK_ONLY_SENDER,
  NOW,
  pollJob,
  row,
  scan,
  setup,
  SHOP_SENDER,
  STRANGER,
} from "../support/app";
import { deferred } from "../support/values";

const UNSUBSCRIBE = "/api/unsubscribe";
const MANUAL_DONE = "/api/manual-done";
/** What the link-only sender's messages carry. */
const LINK = "http://web.example/prefs";

describe("unsubscribe: refused requests", () => {
  it("POST /api/unsubscribe before scan → 400 NO_SCAN", async () => {
    const t = await setup();
    const r = await t.post(UNSUBSCRIBE, {
      senders: [SHOP_SENDER],
      cleanup: "leave",
    });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "NO_SCAN" });
  });

  it("POST /api/unsubscribe with unknown sender or empty list or bad cleanup → 400", async () => {
    const t = await setup();
    await scan(t);
    const bad = [
      { senders: [STRANGER], cleanup: "leave" },
      { senders: [SHOP_SENDER, STRANGER], cleanup: "leave" },
      { senders: [], cleanup: "leave" },
      { senders: SHOP_SENDER, cleanup: "leave" },
      { senders: [42], cleanup: "leave" },
      { cleanup: "leave" },
      { senders: [SHOP_SENDER], cleanup: "delete" },
      { senders: [SHOP_SENDER] },
    ];
    for (const body of bad) {
      const r = await t.post(UNSUBSCRIBE, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      const { error } = r.body as { error?: unknown };
      expect(typeof error).toBe("string");
    }
    expect(t.postOneClick).not.toHaveBeenCalled();
    expect((await t.status()).activeJobId).toBeUndefined();
  });
});

describe("a request without a body", () => {
  it("is refused like an empty one, not answered with 500", async () => {
    const t = await setup();
    await scan(t);
    for (const [path, error] of [
      [UNSUBSCRIBE, "INVALID_SENDERS"],
      [MANUAL_DONE, "UNKNOWN_SENDER"],
    ] as const) {
      const r = await request(t.app)
        .post(path)
        .set("Host", HOST)
        .set("Content-Type", "application/json");
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error });
    }
  });
});

describe("unsubscribe: incremental results", () => {
  it("unsubscribe job results appear incrementally and scan rows get updated statuses", async () => {
    const t = await setup();
    await scan(t);
    const gate = deferred<MethodOutcome>();
    t.postOneClick.mockImplementation((url) =>
      url.includes("blog.example")
        ? gate.promise
        : Promise.resolve({ ok: true, detail: "HTTP 200" }),
    );
    const senders = [SHOP_SENDER, BLOG_SENDER];

    const r = await t.post(UNSUBSCRIBE, { senders, cleanup: "archive" });
    expect(r.status).toBe(202);
    const jobId = jobIdOf(r);
    const partial = await pollJob(t, jobId, (j) => j.results.length === 1);
    expect(partial).toMatchObject({
      kind: "unsubscribe",
      state: "running",
      senders,
      progress: { done: 1, total: 2 },
    });
    expect(partial.results[0]).toMatchObject({
      sender: SHOP_SENDER,
      outcome: "unsubscribed",
      methodUsed: "one-click",
      cleanup: { mode: "archive", ok: true, count: 2 },
    });

    const mid = await t.latestScan();
    expect(row(mid, SHOP_SENDER)).toMatchObject({
      status: "unsubscribed",
      lastAttempt: { outcome: "unsubscribed", method: "one-click", at: NOW },
    });
    expect(row(mid, BLOG_SENDER)?.status).toBe("active");

    gate.resolve({ ok: false, detail: "HTTP 500" });
    const job = await pollJob(t, jobId);
    expect(job).toMatchObject({
      state: "done",
      progress: { done: 2, total: 2 },
    });
    expect(job.results[1]).toMatchObject({
      sender: BLOG_SENDER,
      outcome: "unsubscribed",
      methodUsed: "mailto",
    });

    expect(row(await t.latestScan(), BLOG_SENDER)).toMatchObject({
      status: "unsubscribed",
      lastAttempt: { outcome: "unsubscribed", method: "mailto" },
    });
    expect(t.history.get(BLOG_SENDER)?.outcome).toBe("unsubscribed");
    expect(t.gmail.sent).toHaveLength(1);
    expect(t.gmail.messages.get("s1")?.labels).not.toContain("INBOX");
  });
});

describe("unsubscribe: outcomes", () => {
  it("a duplicated sender is unsubscribed once", async () => {
    const t = await setup();
    await scan(t);
    const r = await t.post(UNSUBSCRIBE, {
      senders: [SHOP_SENDER, SHOP_SENDER],
      cleanup: "leave",
    });
    const job = await pollJob(t, jobIdOf(r));
    expect(job.results).toHaveLength(1);
    expect(t.postOneClick).toHaveBeenCalledTimes(1);
  });

  it("manual outcome sets the row to manual with the link", async () => {
    const t = await setup();
    await scan(t);
    const r = await t.post(UNSUBSCRIBE, {
      senders: [LINK_ONLY_SENDER],
      cleanup: "leave",
    });
    const job = await pollJob(t, jobIdOf(r));
    expect(job.results[0]).toMatchObject({
      outcome: "manual",
      manualUrl: LINK,
    });
    expect(row(await t.latestScan(), LINK_ONLY_SENDER)).toMatchObject({
      status: "manual",
      lastAttempt: {
        outcome: "manual-pending",
        manualUrl: LINK,
      },
    });
  });
});

describe("manual-done", () => {
  it("POST /api/manual-done marks row unsubscribed and writes history", async () => {
    const t = await setup();
    await scan(t);
    const r = await t.post(MANUAL_DONE, { sender: LINK_ONLY_SENDER });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const entry = {
      outcome: "manual-done",
      method: "manual",
      at: NOW,
      detail: "marked done by user",
      manualUrl: LINK,
    };
    expect(t.history.get(LINK_ONLY_SENDER)).toEqual(entry);
    expect(row(await t.latestScan(), LINK_ONLY_SENDER)).toMatchObject({
      status: "unsubscribed",
      lastAttempt: entry,
    });
  });

  it("POST /api/manual-done rejects a sender outside the scan", async () => {
    const t = await setup();
    const early = await t.post(MANUAL_DONE, {
      sender: LINK_ONLY_SENDER,
    });
    expect(early.body).toEqual({ error: "NO_SCAN" });
    await scan(t);
    for (const body of [{ sender: STRANGER }, { sender: 7 }, {}]) {
      const r = await t.post(MANUAL_DONE, body);
      expect(r.status).toBe(400);
    }
    expect(t.history.get(STRANGER)).toBeUndefined();
  });
});
