// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../web/App";
import { json, type FakeServer } from "./support/fakeServer";
import { SIGNED_IN, job, subscription, unsubscribed } from "./support/fixtures";
import {
  click,
  nextPoll,
  openApp,
  search,
  settle,
  setUpPage,
  shownSenders,
  tearDownPage,
} from "./support/page";

const A = "a@x.com";
const START_SCAN = "POST /api/scan";
const GET_STATUS = "GET /api/status";
const PROGRESS = "scan-progress";

let server: FakeServer;
beforeEach(() => {
  server = setUpPage();
});
afterEach(tearDownPage);

describe("before the mailbox", () => {
  it("says it is loading until the server answers", async () => {
    server.status = { ...SIGNED_IN, configured: false };
    render(<App />);
    expect(screen.getByText("Loading…")).toBeDefined();
    await settle();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("says why when the server can't be reached", async () => {
    server.on(GET_STATUS, () => Promise.reject(new TypeError("down")));
    await openApp();
    expect(screen.getByRole("alert").textContent).toBe(
      "Couldn't reach the server: down",
    );
  });

  it("shows the setup steps, and scans nothing, without Google credentials", async () => {
    server.status = { ...SIGNED_IN, configured: false, hasScan: false };
    await openApp();
    expect(screen.getByTestId("setup-notice")).toBeDefined();
    expect(server.requests.map((r) => r.route)).toEqual([GET_STATUS]);
  });

  it("asks a signed-out user to connect, and scans nothing", async () => {
    server.status = { ...SIGNED_IN, signedIn: false, hasScan: false };
    await openApp();
    expect(screen.getByRole("link", { name: "Connect Gmail" })).toBeDefined();
    expect(screen.queryByTestId("expired-message")).toBeNull();
    expect(server.requests.map((r) => r.route)).toEqual([GET_STATUS]);
  });

  it("explains an expired sign-in", async () => {
    server.status = { ...SIGNED_IN, signedIn: false, authError: "expired" };
    await openApp();
    expect(screen.getByTestId("expired-message")).toBeDefined();
  });
});

describe("opening the mailbox", () => {
  it("shows the scan the server holds, without scanning again", async () => {
    server.holdScan([subscription(A)], 3);
    await openApp();
    expect(shownSenders()).toEqual([A]);
    expect(screen.getByTestId("account-email").textContent).toBe(
      "me@example.com",
    );
    expect(screen.getByTestId("skipped-notice").textContent).toBe(
      "3 emails couldn't be read",
    );
    expect(screen.queryByTestId("demo-banner")).toBeNull();
    expect(server.sentTo(START_SCAN)).toEqual([]);
  });

  it("scans by itself when the server holds no scan", async () => {
    server.status = { ...SIGNED_IN, hasScan: false, demo: true };
    server.setJob(job("job-1", { progress: { done: 412, total: 980 } }));
    await openApp();
    expect(screen.getByTestId("demo-banner")).toBeDefined();
    expect(screen.getByRole("status").textContent).toBe(
      "Scanning… 412 / 980 emails",
    );

    server.holdScan([subscription(A)]);
    server.setJob(job("job-1", { state: "done" }));
    await nextPoll();
    expect(shownSenders()).toEqual([A]);
    expect(screen.queryByTestId(PROGRESS)).toBeNull();
  });

  it("follows a scan that is already running instead of starting one", async () => {
    server.status = { ...SIGNED_IN, hasScan: false, activeJobId: "earlier" };
    server.setJob(job("earlier"));
    await openApp();
    expect(screen.getByTestId(PROGRESS)).toBeDefined();
    expect(server.sentTo(START_SCAN)).toEqual([]);
  });
});

describe("opening the mailbox once", () => {
  it("starts one scan only, though StrictMode runs its effects twice", async () => {
    server.status = { ...SIGNED_IN, hasScan: false };
    server.setJob(job("job-1"));
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await settle();
    expect(screen.getByTestId(PROGRESS)).toBeDefined();
    expect(server.sentTo(START_SCAN)).toHaveLength(1);
  });

  it("starts nothing when the page closes while its scan loads", async () => {
    server.status = { ...SIGNED_IN, activeJobId: "earlier" };
    server.setJob(job("earlier"));
    let answer: (res: Response) => void = () => undefined;
    server.on(
      "GET /api/scan/latest",
      () => new Promise((resolve) => (answer = resolve)),
    );
    const { unmount } = render(<App />);
    await settle();
    unmount();
    await act(async () => {
      answer(json({ scannedAt: 0, subscriptions: [], skipped: 0 }));
      await Promise.resolve();
    });
    await nextPoll();
    expect(server.sentTo("GET /api/jobs/earlier")).toEqual([]);
  });
});

describe("signing out", () => {
  it("returns to the sign-in screen and stops following the job", async () => {
    server.holdScan([subscription(A)]);
    server.status = { ...SIGNED_IN, activeJobId: "job-1" };
    server.setJob(job("job-1"));
    await openApp();
    server.status = { ...SIGNED_IN, signedIn: false, hasScan: false };
    await click(screen.getByTestId("signout-button"));
    expect(screen.getByTestId("connect-button")).toBeDefined();
    const polls = server.sentTo("GET /api/jobs/job-1").length;
    await nextPoll();
    expect(server.sentTo("GET /api/jobs/job-1")).toHaveLength(polls);
  });

  it("scans afresh in demo mode, which stays signed in, with the view reset", async () => {
    server.status = { ...SIGNED_IN, demo: true };
    server.holdScan([
      subscription(A),
      subscription("gone@x.com", { status: "unsubscribed" }),
    ]);
    await openApp();
    await click(screen.getByTestId("show-unsubscribed"));
    search("gone");
    expect(shownSenders()).toEqual(["gone@x.com"]);

    server.status = { ...SIGNED_IN, demo: true, hasScan: false };
    server.setJob(job("job-1"));
    await click(screen.getByTestId("signout-button"));
    expect(screen.queryByTestId("subscriptions-table")).toBeNull();

    server.setJob(job("job-1", { state: "done" }));
    await nextPoll();
    expect(shownSenders()).toEqual([A]);
    expect(screen.getByTestId<HTMLInputElement>("search-input").value).toBe("");
  });
});

describe("following an unsubscribe after a reload", () => {
  it("marks its unfinished senders pending on the loaded rows", async () => {
    server.holdScan([subscription(A), subscription("b@x.com")]);
    server.status = { ...SIGNED_IN, activeJobId: "earlier" };
    server.setJob(
      job("earlier", {
        kind: "unsubscribe",
        senders: [A, "b@x.com"],
        results: [unsubscribed(A)],
      }),
    );
    await openApp();
    expect(screen.getByText("Unsubscribing…")).toBeDefined();
    expect(screen.getByText("✅ Unsubscribed")).toBeDefined();
    expect(screen.queryByTestId(PROGRESS)).toBeNull();
  });
});
