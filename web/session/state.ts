import type {
  Job,
  ScanResult,
  SenderResult,
  StatusResponse,
  Subscription,
} from "../../shared/types";
import { applyResults, markedDone } from "./results";

const NONE: ReadonlySet<string> = new Set();

/** Shown when starting an unsubscribe finds another job running (409). It lasts only until that job ends. */
const BUSY_NOTICE =
  "Another job is already running. Try again when it finishes.";

/** What the user has set up on the signed-in page. */
export interface View {
  showUnsubscribed: boolean;
  globalFilter: string;
  selection: Record<string, boolean>;
  /** Selected rows that pass the search: the only rows an unsubscribe may act on (Review Focus 5). */
  visibleSelected: string[];
  /** The senders the confirm dialog is asking about; null when it is closed. */
  confirming: Subscription[] | null;
}

/** Everything the page shows. */
export interface SessionState {
  /** Null until the server first answers. */
  status: StatusResponse | null;
  error: string | null;
  rows: Subscription[] | null;
  skipped: number;
  /** Fixed when a scan loads, so rows changed later in the session stay visible (§3.3). */
  hiddenAtLoad: ReadonlySet<string>;
  /** The running job this page follows; null when none is running. */
  job: Job | null;
  pending: ReadonlySet<string>;
  restarted: boolean;
  /** The results of the last finished unsubscribe job, until dismissed or the next scan. */
  results: SenderResult[] | null;
  /** How many results of which unsubscribe job are already applied to the rows (results only grow). */
  applied: { jobId: string; count: number };
  view: View;
}

/** What can happen to the page: the server's answers and the user's actions. */
export type SessionEvent =
  | { type: "status-read"; status: StatusResponse }
  | { type: "failed"; message: string }
  | { type: "scan-lost" }
  | { type: "scan-loaded"; scan: ScanResult }
  | { type: "scan-requested" }
  | { type: "unsubscribe-requested" }
  | { type: "unsubscribe-started"; senders: string[] }
  | { type: "unsubscribe-refused" }
  | { type: "job-updated"; job: Job; at: number }
  | { type: "job-lost" }
  | { type: "marked-done"; sender: string }
  | { type: "results-dismissed" }
  | { type: "signed-out" }
  | { type: "view-changed"; view: Partial<View> };

export const INITIAL_STATE: SessionState = {
  status: null,
  error: null,
  rows: null,
  skipped: 0,
  hiddenAtLoad: NONE,
  job: null,
  pending: NONE,
  restarted: false,
  results: null,
  applied: { jobId: "", count: 0 },
  view: {
    showUnsubscribed: false,
    globalFilter: "",
    selection: {},
    visibleSelected: [],
    confirming: null,
  },
};

/**
 * Whether a job is running, so no other can start.
 * @param state - The page now.
 * @returns True from the start of a job until its last poll.
 */
export function isBusy(state: SessionState): boolean {
  // Pending senders mean an unsubscribe job is running, even before its first poll answers.
  return state.job !== null || state.pending.size > 0;
}

/**
 * Loads the server's scan into the table.
 * @param state - The page before it.
 * @param scan - The scan the server holds.
 * @returns The page with the new rows and nothing selected.
 */
function withScan(state: SessionState, scan: ScanResult): SessionState {
  const unsubscribed = scan.subscriptions.filter(
    (s) => s.status === "unsubscribed",
  );
  return {
    ...state,
    rows: scan.subscriptions,
    skipped: scan.skipped,
    hiddenAtLoad: new Set(unsubscribed.map((s) => s.sender)),
    view: { ...state.view, selection: {} },
  };
}

/**
 * Applies the results that arrived since the last poll, and marks the remaining senders pending.
 * @param state - The page before this poll.
 * @param job - An unsubscribe job in any state.
 * @param at - When the poll answered, in epoch milliseconds.
 * @returns The page with the rows and pending senders brought up to date.
 */
function withProgress(state: SessionState, job: Job, at: number): SessionState {
  const from = state.applied.jobId === job.id ? state.applied.count : 0;
  const fresh = job.results.slice(from);
  const finished = new Set(job.results.map((r) => r.sender));
  return {
    ...state,
    applied: { jobId: job.id, count: job.results.length },
    rows:
      state.rows && fresh.length > 0
        ? applyResults(state.rows, fresh, at)
        : state.rows,
    pending:
      job.state === "running"
        ? new Set(job.senders.filter((s) => !finished.has(s)))
        : NONE,
  };
}

/**
 * The followed job ended (or is gone), so a busy notice asking to wait for it no longer applies.
 * @param state - The page while it followed the job.
 * @returns The page with no job, keeping any other error.
 */
function withoutJob(state: SessionState): SessionState {
  const error = state.error === BUSY_NOTICE ? null : state.error;
  return { ...state, job: null, error };
}

/**
 * Applies one update of the followed job, scan or unsubscribe: progress, pending rows, results, errors.
 * Every job lands here, whether this page started it or resumed it after a reload.
 * @param state - The page before this poll.
 * @param job - The job as the server reports it.
 * @param at - When the poll answered, in epoch milliseconds.
 * @returns The page after it.
 */
function withJob(state: SessionState, job: Job, at: number): SessionState {
  const polled =
    job.kind === "unsubscribe" ? withProgress(state, job, at) : state;
  if (job.state === "running") return { ...polled, job };

  const ended = withoutJob(polled);
  if (job.state === "error") {
    // An expired sign-in shows the reconnect screen (§10) instead of an error.
    if (job.error?.code === "AUTH_EXPIRED") return ended;
    const what = job.kind === "scan" ? "Scan" : "Unsubscribe";
    const reason = job.error?.message ?? "unknown error";
    return { ...ended, error: `${what} failed: ${reason}` };
  }
  if (job.kind === "scan") return ended;
  return {
    ...ended,
    results: job.results,
    view: { ...ended.view, selection: {} },
  };
}

/**
 * Records a manual sender the user finished, in the table and in the results panel.
 * @param state - The page before it.
 * @param sender - The address the server recorded.
 * @returns The page with that sender unsubscribed.
 */
function withMarkedDone(state: SessionState, sender: string): SessionState {
  const { rows, results } = state;
  return {
    ...state,
    rows:
      rows?.map((row) =>
        row.sender === sender ? { ...row, status: "unsubscribed" } : row,
      ) ?? null,
    results:
      results?.map((r) =>
        r.sender === sender && r.outcome === "manual" ? markedDone(r) : r,
      ) ?? null,
  };
}

/**
 * The page's only state transition. Pure: the session's API calls report what happened as events.
 * @param state - The page before the event.
 * @param event - What happened.
 * @returns The page after it.
 */
export function sessionReducer(
  state: SessionState,
  event: SessionEvent,
): SessionState {
  switch (event.type) {
    case "status-read":
      return { ...state, status: event.status };
    case "failed":
      return { ...state, error: event.message };
    case "scan-lost":
      return { ...state, restarted: true };
    case "scan-loaded":
      return withScan(state, event.scan);
    case "scan-requested":
      // The results' Mark done buttons belong to the scan being replaced.
      return { ...state, restarted: false, error: null, results: null };
    case "unsubscribe-requested":
      return {
        ...state,
        error: null,
        results: null,
        view: { ...state.view, confirming: null },
      };
    case "unsubscribe-started":
      return { ...state, pending: new Set(event.senders) };
    case "unsubscribe-refused":
      return { ...state, error: BUSY_NOTICE };
    case "job-updated":
      return withJob(state, event.job, event.at);
    case "job-lost":
      return { ...withoutJob(state), pending: NONE, restarted: true };
    case "marked-done":
      return withMarkedDone(state, event.sender);
    case "results-dismissed":
      return { ...state, results: null };
    case "signed-out":
      return {
        ...INITIAL_STATE,
        status: state.status,
        applied: state.applied,
      };
    case "view-changed":
      return { ...state, view: { ...state.view, ...event.view } };
  }
}
