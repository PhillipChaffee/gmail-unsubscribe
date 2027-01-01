// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Job } from "../../shared/types";
import type { FakeServer } from "./support/fakeServer";
import { job, needsYou, subscription, unsubscribed } from "./support/fixtures";
import {
  click,
  nextPoll,
  openApp,
  row,
  search,
  select,
  setUpPage,
  shownSenders,
  statusOf,
  tearDownPage,
  unsubscribeSelected,
} from "./support/page";

const A = "a@x.com";
const B = "b@x.com";
const PAIR = [A, B];
const UNSUBSCRIBED = "✅ Unsubscribed";
const START = "unsubscribe-button";
const RESCAN = "rescan-button";
const PANEL = "results-panel";
const SUMMARY = "results-summary";
const ROUTE = "POST /api/unsubscribe";
const PENDING = "Unsubscribing…";

/**
 * The unsubscribe job for both senders, as the server reports it.
 * @param overrides - Fields that differ from a job that just started.
 * @returns The job the page polls.
 */
const pairJob = (overrides: Partial<Job>) =>
  job("job-1", { kind: "unsubscribe", senders: PAIR, ...overrides });

const button = (testId: string) =>
  screen.getByTestId<HTMLButtonElement>(testId);

let server: FakeServer;
beforeEach(async () => {
  server = setUpPage();
  server.holdScan([
    subscription(A),
    subscription(B),
    subscription("old@x.com", { status: "unsubscribed" }),
  ]);
  server.setJob(pairJob({}));
  await openApp();
});
afterEach(tearDownPage);

describe("confirming", () => {
  it("sends the selected senders and the chosen cleanup", async () => {
    select(...PAIR);
    await click(button(START));
    await click(screen.getByLabelText("Archive"));
    await click(button("confirm-submit"));
    expect(server.sentTo(ROUTE)).toEqual([
      { senders: PAIR, cleanup: "archive" },
    ]);
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("starts nothing and keeps the selection when cancelled", async () => {
    select(A);
    await click(button(START));
    await click(button("confirm-cancel"));
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
    expect(server.sentTo(ROUTE)).toEqual([]);
    expect(button(START).textContent).toBe("Unsubscribe from 1 selected");
  });

  it("acts only on the selected rows the search still shows", async () => {
    select(...PAIR);
    search(A);
    expect(button(START).textContent).toBe("Unsubscribe from 1 selected");
    await unsubscribeSelected();
    expect(server.sentTo(ROUTE)).toEqual([{ senders: [A], cleanup: "leave" }]);
  });

  it("needs a selected row that is shown", () => {
    expect(button(START).disabled).toBe(true);
    select(A);
    expect(button(START).disabled).toBe(false);
    search("no such sender");
    expect(button(START).disabled).toBe(true);
  });
});

describe("while the job runs", () => {
  beforeEach(async () => {
    select(...PAIR);
    await unsubscribeSelected();
  });

  it("marks its senders pending and allows no second job", () => {
    expect(PAIR.map(statusOf)).toEqual([PENDING, PENDING]);
    expect(button(START).disabled).toBe(true);
    expect(button(RESCAN).disabled).toBe(true);
  });

  it("shows each result as it arrives", async () => {
    server.setJob(pairJob({ results: [unsubscribed(A)] }));
    await nextPoll();
    expect(PAIR.map(statusOf)).toEqual([UNSUBSCRIBED, PENDING]);
    expect(screen.queryByTestId(PANEL)).toBeNull();
  });

  it("applies each result once, so a later poll doesn't undo Mark done", async () => {
    server.setJob(pairJob({ results: [needsYou(A)] }));
    await nextPoll();
    expect(row(A).getByText("Open").getAttribute("href")).toBe(
      "https://x.com/unsubscribe",
    );
    await click(row(A).getByText("Mark done"));
    expect(statusOf(A)).toBe(UNSUBSCRIBED);

    server.setJob(
      pairJob({ state: "done", results: [needsYou(A), unsubscribed(B)] }),
    );
    await nextPoll();
    expect(PAIR.map(statusOf)).toEqual([UNSUBSCRIBED, UNSUBSCRIBED]);
  });
});

it("allows no second job before the first poll answers", async () => {
  server.on("GET /api/jobs/job-1", () => new Promise(() => undefined));
  select(A);
  await unsubscribeSelected();
  expect(statusOf(A)).toBe(PENDING);
  expect(button(RESCAN).disabled).toBe(true);
});

describe("once the job is done", () => {
  beforeEach(async () => {
    server.setJob(
      pairJob({ state: "done", results: [needsYou(A), unsubscribed(B)] }),
    );
    select(...PAIR);
    await unsubscribeSelected();
  });

  it("lists the results, clears the selection and allows another job", () => {
    expect(screen.getByTestId(SUMMARY).textContent).toBe(
      "✅ 1 unsubscribed · ↗ 1 needs you",
    );
    expect(button(START).textContent).toBe("Unsubscribe from 0 selected");
    expect(button(RESCAN).disabled).toBe(false);
  });

  it("counts a sender marked done as unsubscribed, in the panel and the table", async () => {
    await click(within(screen.getByTestId(PANEL)).getByText("Mark done"));
    expect(server.sentTo("POST /api/manual-done")).toEqual([{ sender: A }]);
    expect(screen.getByTestId(SUMMARY).textContent).toBe("✅ 2 unsubscribed");
    expect(screen.getByText("marked done by user")).toBeDefined();
    expect(statusOf(A)).toBe(UNSUBSCRIBED);
  });

  it("keeps the rows when the panel is dismissed", async () => {
    await click(button("results-dismiss"));
    expect(screen.queryByTestId(PANEL)).toBeNull();
    expect(statusOf(B)).toBe(UNSUBSCRIBED);
  });

  it("hides senders by their status when the scan loaded, not by their status now", async () => {
    expect(shownSenders()).toEqual(PAIR);
    await click(screen.getByTestId("show-unsubscribed"));
    expect(shownSenders()).toEqual([...PAIR, "old@x.com"]);
  });
});

it("replaces the results and the hidden senders on a rescan", async () => {
  server.setJob(pairJob({ state: "done", results: [unsubscribed(A)] }));
  select(A);
  await unsubscribeSelected();
  expect(screen.getByTestId(PANEL)).toBeDefined();

  server.nextJobId = "job-2";
  server.holdScan([
    subscription(A, { status: "unsubscribed" }),
    subscription(B),
  ]);
  server.setJob(job("job-2", { state: "done" }));
  await click(button(RESCAN));
  expect(screen.queryByTestId(PANEL)).toBeNull();
  expect(shownSenders()).toEqual([B]);
});
