import { describe, expect, it, vi } from "vitest";
import type { ScanResult } from "../../shared/types";
import {
  BLOG_SENDER,
  jobIdOf,
  LINK_ONLY_SENDER,
  NOW,
  pollJob,
  row,
  setup,
  SHOP_SENDER,
} from "../support/app";
import { deferred } from "../support/values";

describe("scan", () => {
  it("POST /api/scan → 202 jobId; polling /api/jobs/:id reaches done; /api/scan/latest returns subscriptions", async () => {
    const t = await setup();
    expect((await t.get("/api/scan/latest")).status).toBe(404);
    const r = await t.post("/api/scan");
    expect(r.status).toBe(202);
    const job = await pollJob(t, jobIdOf(r));
    expect(job).toMatchObject({
      kind: "scan",
      state: "done",
      progress: { done: 4, total: 4 },
    });

    const latest = await t.get("/api/scan/latest");
    expect(latest.status).toBe(200);
    const result = latest.body as ScanResult;
    expect(result.scannedAt).toBe(NOW);
    expect(result.skipped).toBe(0);
    expect(result.subscriptions.map((s) => s.sender).sort()).toEqual([
      BLOG_SENDER,
      LINK_ONLY_SENDER,
      SHOP_SENDER,
    ]);
    expect(row(result, SHOP_SENDER)).toMatchObject({
      count: 2,
      method: "one-click",
      status: "active",
    });
    expect((await t.status()).hasScan).toBe(true);
  });

  it("POST /api/scan while running → 409 activeJobId", async () => {
    const t = await setup();
    const gate = deferred<string[]>();
    vi.spyOn(t.gmail, "listMessageIds").mockImplementationOnce(
      () => gate.promise,
    );
    const first = await t.post("/api/scan");
    expect(first.status).toBe(202);
    const jobId = jobIdOf(first);

    const second = await t.post("/api/scan");
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ activeJobId: jobId });
    expect((await t.status()).activeJobId).toBe(jobId);

    gate.resolve([]);
    expect((await pollJob(t, jobId)).state).toBe("done");
    expect((await t.status()).activeJobId).toBeUndefined();
  });
});
