import { describe, expect, it } from "vitest";
import { AuthExpiredError } from "../server/gmail/types";
import { JobRegistry, type JobControl } from "../server/jobs";
import type { Job, SenderResult } from "../shared/types";
import { deferred, present } from "./support/values";

const tick = () => new Promise((r) => setImmediate(r));
const done = () => Promise.resolve();
const result = (sender: string): SenderResult => ({
  sender,
  outcome: "unsubscribed",
  detail: "ok",
});

/**
 * Starts a job that must not find another one running.
 *
 * @param reg - Keeps the job, so its state can be read by id.
 * @param run - The job's body.
 * @param senders - Given, the job is an unsubscribe; otherwise a scan.
 * @returns The new job's id.
 */
function startJob(
  reg: JobRegistry,
  run: (ctl: JobControl) => Promise<void>,
  senders: string[] = [],
): string {
  const started = reg.start(
    senders.length ? "unsubscribe" : "scan",
    senders,
    run,
  );
  if (!started.ok) throw new Error("another job is running");
  return started.job.id;
}

const jobOf = (reg: JobRegistry, id: string): Job => present(reg.get(id), id);

/**
 * Runs a job to its end.
 *
 * @param run - The job's body; it must settle without waiting for I/O.
 * @param reg - Passed in by tests that go on to use it.
 * @returns What the registry says about the job afterwards.
 */
async function finishedJob(
  run: () => Promise<void>,
  reg = new JobRegistry(),
): Promise<Job> {
  const id = startJob(reg, run);
  await tick();
  return jobOf(reg, id);
}

describe("JobRegistry: a running job", () => {
  it("start returns running job; second start while running → {ok:false, activeJobId}", () => {
    const reg = new JobRegistry();
    const a = reg.start("scan", [], () => deferred<undefined>().promise);
    expect(a.ok).toBe(true);
    if (!a.ok) throw new Error("the first job must start");
    expect(a.job.state).toBe("running");
    expect(reg.active?.id).toBe(a.job.id);
    const b = reg.start("unsubscribe", ["x"], done);
    expect(b).toEqual({ ok: false, activeJobId: a.job.id });
  });

  it("progress and results visible via get()", () => {
    const reg = new JobRegistry();
    const d = deferred<undefined>();
    let ctl: JobControl | undefined;
    const id = startJob(
      reg,
      (c) => {
        ctl = c;
        return d.promise;
      },
      ["a@x.com"],
    );
    ctl?.setProgress(1, 3);
    ctl?.addResult(result("a@x.com"));
    const j = jobOf(reg, id);
    expect(j.progress).toEqual({ done: 1, total: 3 });
    expect(j.results).toEqual([result("a@x.com")]);
    expect(j.senders).toEqual(["a@x.com"]);
    d.resolve(undefined);
  });

  it("JobControl methods are safe to call unbound", () => {
    const reg = new JobRegistry();
    const d = deferred<undefined>();
    const id = startJob(reg, ({ setProgress, addResult }) => {
      setProgress(2, 5);
      addResult(result("b@x.com"));
      return d.promise;
    });
    expect(jobOf(reg, id).progress).toEqual({ done: 2, total: 5 });
    expect(jobOf(reg, id).results).toHaveLength(1);
    d.resolve(undefined);
  });
});

describe("JobRegistry: how a job ends", () => {
  it("resolve → done with finishedAt", async () => {
    const reg = new JobRegistry({ now: () => 42 });
    const j = await finishedJob(done, reg);
    expect(j.state).toBe("done");
    expect(j.finishedAt).toBe(42);
    expect(j.startedAt).toBe(42);
    expect(reg.active).toBeUndefined();
  });

  it("AuthExpiredError → error AUTH_EXPIRED", async () => {
    const j = await finishedJob(() => Promise.reject(new AuthExpiredError()));
    expect(j.state).toBe("error");
    expect(j.error).toEqual({
      code: "AUTH_EXPIRED",
      message: "Google sign-in expired",
    });
    expect(j.finishedAt).toBeDefined();
  });

  it("generic Error → INTERNAL with message", async () => {
    const j = await finishedJob(() => Promise.reject(new Error("boom")));
    expect(j.error).toEqual({ code: "INTERNAL", message: "boom" });
  });

  it("non-Error rejection → INTERNAL", async () => {
    const d = deferred<undefined>();
    d.reject("str");
    const j = await finishedJob(() => d.promise);
    expect(j.error).toEqual({ code: "INTERNAL", message: "str" });
  });

  it("error with numeric status → GMAIL_ERROR", async () => {
    const reg = new JobRegistry();
    const rateLimited = Object.assign(new Error("rate"), { status: 429 });
    const id = startJob(reg, () => Promise.reject(rateLimited));
    expect(reg.start("scan", [], done).ok).toBe(false);
    await tick();
    expect(jobOf(reg, id).error).toEqual({
      code: "GMAIL_ERROR",
      message: "rate",
    });
    const answered = Object.assign(new Error("g"), { response: {} });
    const next = await finishedJob(() => Promise.reject(answered), reg);
    expect(next.error?.code).toBe("GMAIL_ERROR");
  });

  it("a synchronous throw in run is captured as an error", async () => {
    const j = await finishedJob(() => {
      throw new Error("sync");
    });
    expect(j.error?.message).toBe("sync");
  });
});

describe("JobRegistry: after a job", () => {
  it("after done, a new job can start", async () => {
    const reg = new JobRegistry();
    reg.start("scan", [], done);
    await tick();
    expect(reg.start("scan", [], done).ok).toBe(true);
  });

  it("keeps only 20 finished jobs", async () => {
    const reg = new JobRegistry();
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) {
      ids.push(startJob(reg, done));
      await tick();
    }
    const kept = ids.map((id) => reg.get(id) !== undefined);
    expect(kept.slice(0, 5)).toEqual(Array(5).fill(false));
    expect(kept.slice(5)).toEqual(Array(20).fill(true));
  });

  it("clear drops all jobs", async () => {
    const reg = new JobRegistry();
    const id = startJob(reg, done);
    await tick();
    reg.clear();
    expect(reg.get(id)).toBeUndefined();
    expect(reg.active).toBeUndefined();
  });
});
