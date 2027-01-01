// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../shared/types";
import { json, type FakeServer } from "./support/fakeServer";
import {
  SIGNED_IN,
  job,
  needsYou,
  subscription,
  unsubscribed,
} from "./support/fixtures";
import {
  click,
  nextPoll,
  openApp,
  select,
  setUpPage,
  statusOf,
  tearDownPage,
  unsubscribeSelected,
} from "./support/page";

const A = "a@x.com";
const B = "b@x.com";
const BUSY_NOTICE =
  "Another job is already running. Try again when it finishes.";
const RESTARTED = "The server restarted, rescan to continue.";
const START_UNSUBSCRIBE = "POST /api/unsubscribe";
const NOT_SIGNED_IN = { error: "NOT_SIGNED_IN" };
const SIGNED_IN_ERROR = "Request failed: NOT_SIGNED_IN (HTTP 401)";

const alertText = () => screen.queryByRole("alert")?.textContent;
const restartNotice = () => screen.queryByTestId("restart-notice")?.textContent;
const rescan = () => click(screen.getByTestId("rescan-button"));

let server: FakeServer;
beforeEach(async () => {
  server = setUpPage();
  server.holdScan([
    subscription(A),
    subscription(B, { status: "manual", method: "manual" }),
  ]);
  await openApp();
});
afterEach(tearDownPage);

describe("starting while another job runs", () => {
  /** The job another tab started. */
  const other: Partial<Job> = { kind: "unsubscribe", senders: [B] };

  beforeEach(async () => {
    server.on(START_UNSUBSCRIBE, () => json({ activeJobId: "o" }, 409));
    server.setJob(job("o", other));
    select(A);
    await unsubscribeSelected();
  });

  it("follows that job, with a notice that lasts until it ends", async () => {
    expect(alertText()).toBe(BUSY_NOTICE);
    expect(statusOf(A)).toBe("");
    expect(statusOf(B)).toBe("Unsubscribing…");
    await nextPoll();
    expect(alertText()).toBe(BUSY_NOTICE);

    const results = [unsubscribed(B)];
    server.setJob(job("o", { ...other, state: "done", results }));
    await nextPoll();
    expect(alertText()).toBeUndefined();
    expect(statusOf(B)).toBe("✅ Unsubscribed");
  });

  it("drops the notice when that job is gone with a restarted server", async () => {
    server.on("GET /api/jobs/o", () => json({ error: "NOT_FOUND" }, 404));
    await nextPoll();
    expect(alertText()).toBeUndefined();
    expect(restartNotice()).toBe(RESTARTED);
    expect(statusOf(B)).toContain("↗ Manual");
  });

  it("keeps an unrelated error when that job ends", async () => {
    const results = [needsYou(B)];
    server.setJob(job("o", { ...other, results }));
    await nextPoll();
    server.on("POST /api/manual-done", () => json({ error: "DISK" }, 500));
    await click(screen.getByText("Mark done"));
    expect(alertText()).toBe("Request failed: DISK (HTTP 500)");

    server.setJob(job("o", { ...other, state: "done", results }));
    await nextPoll();
    expect(alertText()).toBe("Request failed: DISK (HTTP 500)");
  });
});

it("follows the running job when a rescan finds one", async () => {
  server.on("POST /api/scan", () => json({ activeJobId: "o" }, 409));
  server.setJob(job("o"));
  await rescan();
  expect(screen.getByTestId("scan-progress")).toBeDefined();
  expect(alertText()).toBeUndefined();
});

describe("a server that lost the scan", () => {
  it("shows the restart notice, not the raw error, until the next scan", async () => {
    server.on(START_UNSUBSCRIBE, () => json({ error: "NO_SCAN" }, 400));
    select(A);
    await unsubscribeSelected();
    expect(restartNotice()).toBe(RESTARTED);
    expect(alertText()).toBeUndefined();

    server.setJob(job("job-1"));
    await rescan();
    expect(restartNotice()).toBeUndefined();
  });

  it("shows other 400 answers as errors", async () => {
    server.on(START_UNSUBSCRIBE, () => json({ error: "BAD" }, 400));
    select(A);
    await unsubscribeSelected();
    expect(alertText()).toBe("Request failed: BAD (HTTP 400)");
    expect(restartNotice()).toBeUndefined();
  });

  it("shows the restart notice when a finished scan can't be loaded", async () => {
    server.scan = null;
    server.setJob(job("job-1", { state: "done" }));
    await rescan();
    expect(restartNotice()).toBe(RESTARTED);
  });
});

describe("a 401", () => {
  beforeEach(() => {
    server.on("POST /api/scan", () => json(NOT_SIGNED_IN, 401));
  });

  it("shows the sign-in screen when the server says the sign-in ended", async () => {
    server.status = { ...SIGNED_IN, signedIn: false, authError: "expired" };
    await rescan();
    expect(screen.getByTestId("expired-message")).toBeDefined();
  });

  it("shows the error when the server still reports a sign-in", async () => {
    await rescan();
    expect(alertText()).toBe(SIGNED_IN_ERROR);
  });

  it("shows the error when the status can't be read either", async () => {
    server.on("GET /api/status", () => Promise.reject(new TypeError("down")));
    await rescan();
    expect(alertText()).toBe(SIGNED_IN_ERROR);
  });
});

describe("a job that fails", () => {
  const failed = { state: "error" } as const;

  it("shows the reconnect screen when the sign-in expired", async () => {
    const error = { code: "AUTH_EXPIRED", message: "expired" } as const;
    server.setJob(job("job-1", { ...failed, error }));
    server.status = { ...SIGNED_IN, signedIn: false, authError: "expired" };
    await rescan();
    expect(screen.getByTestId("expired-message")).toBeDefined();
  });

  it("names the scan and the reason", async () => {
    const error = { code: "GMAIL_ERROR", message: "quota exceeded" } as const;
    server.setJob(job("job-1", { ...failed, error }));
    await rescan();
    expect(alertText()).toBe("Scan failed: quota exceeded");
    expect(screen.queryByTestId("scan-progress")).toBeNull();
  });

  it("names the unsubscribe, and its senders are no longer pending", async () => {
    server.setJob(
      job("job-1", { ...failed, kind: "unsubscribe", senders: [A] }),
    );
    select(A);
    await unsubscribeSelected();
    expect(alertText()).toBe("Unsubscribe failed: unknown error");
    expect(statusOf(A)).toBe("");
  });
});

it("shows a failure that isn't an Error as text", async () => {
  server.on("POST /api/auth/logout", vi.fn().mockRejectedValue("offline"));
  await click(screen.getByTestId("signout-button"));
  expect(alertText()).toBe("offline");
});
