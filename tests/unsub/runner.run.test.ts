import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthExpiredError } from "../../server/gmail/types";
import type { MethodOutcome } from "../../server/unsub/methods";
import { runUnsubscribe } from "../../server/unsub/runner";
import type { SenderResult } from "../../shared/types";
import { MAILTO, RunnerFixture, sub } from "./runner.fixture";

let t: RunnerFixture;
beforeEach(async () => {
  t = await RunnerFixture.open();
});

describe("runUnsubscribe", () => {
  it("runUnsubscribe calls onResult per sender and respects concurrency 4", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const postOneClick = vi.fn(async (): Promise<MethodOutcome> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { ok: true, detail: "HTTP 200" };
    });
    const subs = Array.from({ length: 10 }, (_, i) =>
      sub(`s${String(i)}@shop.com`, {
        oneClickUrl: `https://unsub.shop.com/u/${String(i)}`,
      }),
    );
    const seen: SenderResult[] = [];

    const results = await runUnsubscribe(subs, "leave", {
      ...t.makeDeps({ postOneClick }),
      onResult: (r) => {
        seen.push(r);
      },
    });

    expect(maxInFlight).toBe(4);
    expect(postOneClick).toHaveBeenCalledTimes(10);
    expect(seen.map((r) => r.sender).sort()).toEqual(
      subs.map((s) => s.sender).sort(),
    );
    expect(results.map((r) => r.sender)).toEqual(subs.map((s) => s.sender));
    expect(results.every((r) => r.outcome === "unsubscribed")).toBe(true);
    for (const s of subs)
      expect(t.history.get(s.sender)).toMatchObject({
        outcome: "unsubscribed",
      });
  });

  it("concurrency can be overridden", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const postOneClick = vi.fn(async (): Promise<MethodOutcome> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { ok: true, detail: "HTTP 200" };
    });
    const subs = Array.from({ length: 5 }, (_, i) =>
      sub(`s${String(i)}@shop.com`, {
        oneClickUrl: `https://unsub.shop.com/u/${String(i)}`,
      }),
    );

    await runUnsubscribe(subs, "leave", {
      ...t.makeDeps({ postOneClick, concurrency: 2 }),
      onResult: () => {},
    });

    expect(maxInFlight).toBe(2);
  });
});

describe("runUnsubscribe: onResult throws", () => {
  it("the other senders still run, then the run rejects with the error", async () => {
    const onResult = vi.fn((r: SenderResult) => {
      if (r.sender === "a@shop.com") throw new Error("job is gone");
    });
    await expect(
      runUnsubscribe([sub("a@shop.com", {}), sub("b@shop.com", {})], "leave", {
        ...t.makeDeps({ concurrency: 1 }),
        onResult,
      }),
    ).rejects.toThrow("job is gone");
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(t.history.get("b@shop.com")).toMatchObject({ outcome: "failed" });
  });
});

describe("runUnsubscribe: expired sign-in", () => {
  it("AuthExpiredError aborts runUnsubscribe and rejects", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const postOneClick = vi.fn(async (): Promise<MethodOutcome> => {
      await gate;
      return { ok: true, detail: "HTTP 200" };
    });
    t.gmail.failNext = { method: "sendRaw", error: new AuthExpiredError() };
    const subs = [
      sub("expired@shop.com", { mailto: MAILTO }), // Hits AuthExpiredError
      sub("inflight@shop.com", {
        oneClickUrl: "https://unsub.shop.com/u/inflight",
      }), // Already running, must finish
      ...Array.from({ length: 4 }, (_, i) =>
        sub(`later${String(i)}@shop.com`, {
          oneClickUrl: `https://unsub.shop.com/u/${String(i)}`,
        }),
      ),
    ];
    const onResult = vi.fn();

    const run = runUnsubscribe(subs, "leave", {
      ...t.makeDeps({ postOneClick, concurrency: 2 }),
      onResult,
    });
    let settled = false;
    run.then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(settled).toBe(false); // Still waiting for the in-flight sender
    release();
    await expect(run).rejects.toBeInstanceOf(AuthExpiredError);

    expect(postOneClick).toHaveBeenCalledTimes(1);
    expect(postOneClick).toHaveBeenCalledWith(
      "https://unsub.shop.com/u/inflight",
    );
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith(
      expect.objectContaining({
        sender: "inflight@shop.com",
        outcome: "unsubscribed",
      }),
    );
    for (let i = 0; i < 4; i++)
      expect(t.history.get(`later${String(i)}@shop.com`)).toBeUndefined();
  });
});
