import { describe, expect, it, vi } from "vitest";
import { jobIdOf, pollJob, setup } from "../support/app";
import { deferred } from "../support/values";

describe("jobs", () => {
  it("GET /api/jobs/unknown → 404", async () => {
    const t = await setup();
    const r = await t.get("/api/jobs/unknown");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "NOT_FOUND" });
  });

  it("a running job reports how long Gmail holds it back; a finished one doesn't", async () => {
    const t = await setup();
    const gate = deferred<string[]>();
    vi.spyOn(t.gmail, "listMessageIds").mockReturnValue(gate.promise);
    Object.assign(t.gmail, { limitWaitMs: () => 12_000 });
    const id = jobIdOf(await t.post("/api/scan"));
    expect((await t.get(`/api/jobs/${id}`)).body).toMatchObject({
      state: "running",
      waitMs: 12_000,
    });
    gate.resolve([]);
    expect(await pollJob(t, id)).not.toHaveProperty("waitMs");
  });
});
