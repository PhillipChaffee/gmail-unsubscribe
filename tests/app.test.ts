import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  holdOneClicks,
  HOST,
  jobIdOf,
  LINK_ONLY,
  LINK_ONLY_SENDER,
  mailtoOnlySpec,
  oneClickSpec,
  pollJob,
  scan,
  senderOf,
  setup,
  setupGoogle,
  watchJobs,
} from "./support/app";

type App = Awaited<ReturnType<typeof setup>>["app"];

const RESET = "/__fake/reset";
const EVIL_ORIGIN = "http://evil.example";

// The way a test harness or a plain HTML form sends it: no JSON content type.
const barePost = (app: App, path: string) =>
  request(app).post(path).set("Host", HOST);

const wrongHost = (app: App) =>
  request(app).get("/api/status").set("Host", "evil.example:3000");

const foreignPost = (app: App) =>
  barePost(app, "/api/scan").set("Origin", EVIL_ORIGIN).send({});

describe("guards", () => {
  it("foreign Origin POST → 403; text/plain POST → 415; bad Host → 403", async () => {
    const t = await setup();
    expect((await foreignPost(t.app)).status).toBe(403);
    const plain = await barePost(t.app, "/api/scan")
      .set("Content-Type", "text/plain")
      .send("{}");
    expect(plain.status).toBe(415);
    expect((await wrongHost(t.app)).status).toBe(403);
    expect((await t.status()).activeJobId).toBeUndefined();
  });

  it("every response forbids framing, so no site can overlay the app and redress clicks", async () => {
    const t = await setup();
    // Stands in for the SPA
    t.app.get("/", (_req, res) => {
      res.type("html").send("<!doctype html><p>app</p>");
    });
    const responses = [
      await t.get("/"),
      await t.get("/api/status"),
      await t.post("/api/scan"),
      await wrongHost(t.app),
      await foreignPost(t.app),
    ];
    responses.forEach((r, i) => {
      const which = `response ${String(i)}`;
      expect(r.headers["x-frame-options"], which).toBe("DENY");
      expect(r.headers["content-security-policy"], which).toBe(
        "frame-ancestors 'none'",
      );
    });
  });
});

describe("JSON errors", () => {
  it("unknown /api routes and malformed JSON get JSON errors", async () => {
    const t = await setup();
    const missing = await t.get("/api/nope");
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "NOT_FOUND" });
    const malformed = await barePost(t.app, "/api/scan")
      .set("Content-Type", "application/json")
      .send("{oops");
    expect(malformed.status).toBe(400);
    expect(malformed.body).toEqual({ error: "BAD_REQUEST" });
  });

  it("an unexpected failure is logged and answered with 500 INTERNAL, without its message", async () => {
    const t = await setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("reseed broke");
    t.demoReset.mockRejectedValue(failure);
    const r = await barePost(t.app, RESET);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: "INTERNAL" });
    expect(error).toHaveBeenCalledWith(failure);
    error.mockRestore();
  });
});

describe("demo endpoints", () => {
  it("serves the fake one-click endpoints without the JSON requirement", async () => {
    const t = await setup();
    expect((await barePost(t.app, "/__fake/unsub/ok/x1")).status).toBe(200);
    expect((await barePost(t.app, "/__fake/unsub/fail/x1")).status).toBe(500);
  });

  it("are not mounted outside demo mode", async () => {
    const t = await setupGoogle();
    expect((await barePost(t.app, RESET)).status).toBe(404);
    expect((await barePost(t.app, "/__fake/unsub/ok/x1")).status).toBe(404);
  });

  it("POST /__fake/reset refuses a cross-site Origin", async () => {
    const t = await setup();
    const r = await barePost(t.app, RESET).set("Origin", EVIL_ORIGIN);
    expect(r.status).toBe(403);
    expect(t.demoReset).not.toHaveBeenCalled();
  });

  it("POST /__fake/reset reseeds and clears history, jobs and the scan", async () => {
    const t = await setup();
    const scanJobId = jobIdOf(await t.post("/api/scan"));
    await pollJob(t, scanJobId);
    await t.post("/api/manual-done", { sender: LINK_ONLY_SENDER });

    const r = await barePost(t.app, RESET);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    expect(t.demoReset).toHaveBeenCalledTimes(1);
    expect(t.history.all()).toEqual({});
    expect((await t.status()).hasScan).toBe(false);
    expect((await t.get(`/api/jobs/${scanJobId}`)).status).toBe(404);
  });
});

describe("a demo reset during an unsubscribe", () => {
  it("POST /__fake/reset stops a running unsubscribe, so it can't refill the cleared history", async () => {
    const specs = [
      oneClickSpec(1),
      LINK_ONLY,
      oneClickSpec(2),
      oneClickSpec(3),
      oneClickSpec(4),
      mailtoOnlySpec(1),
    ];
    const t = await setup({ specs });
    await scan(t);
    const posts = holdOneClicks(t.postOneClick);
    const trash = vi.spyOn(t.gmail, "trash");
    const job = watchJobs(t.jobs);

    await t.post("/api/unsubscribe", {
      senders: specs.map(senderOf),
      cleanup: "trash",
    });
    // The link-only sender finishes first (recorded and cleaned up before the reset); four one-click POSTs then wait.
    await vi.waitFor(() => {
      expect(posts).toHaveLength(4);
      expect(t.history.get(LINK_ONLY_SENDER)?.outcome).toBe("manual-pending");
    });
    expect(trash.mock.calls).toEqual([[["l1"]]]);

    expect((await barePost(t.app, RESET)).status).toBe(200);
    t.postOneClick.mockResolvedValue({ ok: true, detail: "HTTP 200" });
    for (const d of posts) d.resolve({ ok: true, detail: "HTTP 200" });
    await vi.waitFor(() => {
      expect(job(0).state).not.toBe("running");
    });

    expect(t.history.all()).toEqual({});
    expect(t.gmail.sent).toEqual([]);
    expect(trash).toHaveBeenCalledTimes(1);
    expect(t.postOneClick).toHaveBeenCalledTimes(4);
  });
});
