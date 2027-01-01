import { describe, expect, it } from "vitest";
import { setup } from "../support/app";

describe("jobs", () => {
  it("GET /api/jobs/unknown → 404", async () => {
    const t = await setup();
    const r = await t.get("/api/jobs/unknown");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "NOT_FOUND" });
  });
});
