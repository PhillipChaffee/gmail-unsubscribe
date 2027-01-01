import type {
  CleanupMode,
  Job,
  StatusResponse,
  Subscription,
} from "../../shared/types";
import { ApiError, api, pollJob } from "../api";
import type { SessionEvent } from "./state";

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * The page's conversation with the server: it makes the API calls, follows one job at a time, and reports
 * what happened as events. The public actions are bound, so they can be passed as handlers.
 */
export class SessionController {
  readonly #dispatch: (event: SessionEvent) => void;
  #stopPolling: () => void = () => undefined;

  constructor(dispatch: (event: SessionEvent) => void) {
    this.#dispatch = dispatch;
  }

  /**
   * Opens the page: reads the status and shows its screen.
   * @returns Closes it: nothing is started after that, and polling stops.
   */
  readonly open = (): (() => void) => {
    let cancelled = false;
    api
      .status()
      .then((s) => (cancelled ? undefined : this.#enter(s, () => cancelled)))
      .catch(this.#fail);
    return () => {
      cancelled = true;
      this.#stopPolling();
    };
  };

  readonly rescan = (): void => {
    this.#startScan().catch(this.#fail);
  };

  readonly unsubscribe = (subs: Subscription[], cleanup: CleanupMode): void => {
    this.#startUnsubscribe(subs, cleanup).catch(this.#fail);
  };

  readonly markDone = (sender: string): void => {
    api
      .manualDone(sender)
      .then(() => {
        this.#dispatch({ type: "marked-done", sender });
      })
      .catch(this.#fail);
  };

  readonly signOut = (): void => {
    this.#endSession().catch(this.#fail);
  };

  readonly #fail = (err: unknown): void => {
    // The server no longer holds the scan these rows came from (it restarted): §10's notice, not a raw error.
    if (
      err instanceof ApiError &&
      err.status === HTTP_BAD_REQUEST &&
      err.code === "NO_SCAN"
    ) {
      this.#dispatch({ type: "scan-lost" });
      return;
    }
    const showError = () => {
      this.#dispatch({ type: "failed", message: message(err) });
    };
    // A 401 means the sign-in ended meanwhile: show the screen the server now reports.
    if (err instanceof ApiError && err.status === HTTP_UNAUTHORIZED) {
      api.status().then((s) => {
        this.#showScreen(s);
        if (s.signedIn) showError();
      }, showError);
      return;
    }
    showError();
  };

  #showScreen(status: StatusResponse): void {
    this.#dispatch({ type: "status-read", status });
  }

  /**
   * Shows the screen for `s`. Signed in: loads the scan, then follows the active job, or starts a scan if there is none.
   * The scan loads even when a job is active (the brief's step 4 reads "else if"): a resumed unsubscribe job marks
   * its senders pending on these rows, so they must be there first.
   * @param s - The status just read.
   * @param cancelled - Whether the page closed meanwhile, so no job may be started or followed.
   */
  async #enter(
    s: StatusResponse,
    cancelled: () => boolean = () => false,
  ): Promise<void> {
    this.#showScreen(s);
    if (!s.configured || !s.signedIn) return;
    if (s.hasScan) await this.#loadScan();
    if (cancelled()) return;
    if (s.activeJobId) this.#follow(s.activeJobId);
    else if (!s.hasScan) await this.#startScan();
  }

  async #loadScan(): Promise<void> {
    const scan = await api.latestScan();
    this.#dispatch(
      scan ? { type: "scan-loaded", scan } : { type: "scan-lost" },
    );
  }

  async #startScan(): Promise<void> {
    this.#dispatch({ type: "scan-requested" });
    const started = await api.startScan();
    this.#follow(started.ok ? started.jobId : started.activeJobId);
  }

  /**
   * Runs the confirmed unsubscribe: its senders show "Unsubscribing…" until their results arrive (§3.5).
   * @param subs - The rows the dialog asked about.
   * @param cleanup - What to do with the emails already received.
   */
  async #startUnsubscribe(
    subs: Subscription[],
    cleanup: CleanupMode,
  ): Promise<void> {
    this.#dispatch({ type: "unsubscribe-requested" });
    const senders = subs.map((s) => s.sender);
    const started = await api.startUnsubscribe({ senders, cleanup });
    if (!started.ok) {
      this.#dispatch({ type: "unsubscribe-refused" });
      this.#follow(started.activeJobId);
      return;
    }
    this.#dispatch({ type: "unsubscribe-started", senders });
    this.#follow(started.jobId);
  }

  async #endSession(): Promise<void> {
    this.#stopPolling();
    await api.logout();
    this.#dispatch({ type: "signed-out" });
    await this.#enter(await api.status()); // Demo mode stays signed in and scans again
  }

  #follow(jobId: string): void {
    this.#stopPolling();
    this.#stopPolling = pollJob(jobId, (job) => {
      this.#onJob(job).catch(this.#fail);
    });
  }

  async #onJob(job: Job | null): Promise<void> {
    if (!job) {
      this.#dispatch({ type: "job-lost" });
      return;
    }
    this.#dispatch({ type: "job-updated", job, at: Date.now() });
    if (job.state === "done" && job.kind === "scan") await this.#loadScan();
    if (job.state === "error" && job.error?.code === "AUTH_EXPIRED")
      this.#showScreen(await api.status());
  }
}
