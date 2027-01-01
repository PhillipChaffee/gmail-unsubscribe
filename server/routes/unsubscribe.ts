import type { Express, Response } from "express";
import { statusFromResult } from "../../shared/status";
import type {
  CleanupMode,
  HistoryEntry,
  ScanResult,
  Subscription,
} from "../../shared/types";
import type { AppDeps } from "../appDeps";
import { HTTP_STATUS } from "../httpStatus";
import { requireSignedIn, type Sessions } from "../session";
import { runUnsubscribe } from "../unsub/runner";
import { sendJobStart } from "./jobs";

const CLEANUP_MODES: readonly string[] = [
  "leave",
  "archive",
  "trash",
] satisfies CleanupMode[];

const isCleanupMode = (v: unknown): v is CleanupMode =>
  typeof v === "string" && CLEANUP_MODES.includes(v);

const refuse = (res: Response, error: string) =>
  res.status(HTTP_STATUS.BAD_REQUEST).json({ error });

/**
 * Validates an unsubscribe body against the scan; duplicate senders are run once.
 *
 * @param body - The request's JSON, of any shape.
 * @param scan - Only senders listed here are accepted.
 * @returns The scan's rows to unsubscribe and the cleanup mode, or the error code to answer with.
 */
function parseUnsubscribe(
  body: unknown,
  scan: ScanResult,
): { subs: Subscription[]; cleanup: CleanupMode } | { error: string } {
  const { senders, cleanup } = (body ?? {}) as {
    senders?: unknown;
    cleanup?: unknown;
  };
  if (
    !Array.isArray(senders) ||
    senders.length === 0 ||
    !senders.every((s): s is string => typeof s === "string")
  ) {
    return { error: "INVALID_SENDERS" };
  }
  if (!isCleanupMode(cleanup)) return { error: "INVALID_CLEANUP" };
  const rows = new Map(scan.subscriptions.map((s) => [s.sender, s]));
  const subs: Subscription[] = [];
  for (const sender of new Set(senders)) {
    const row = rows.get(sender);
    if (!row) return { error: "UNKNOWN_SENDER" };
    subs.push(row);
  }
  return { subs, cleanup };
}

/**
 * Adds POST /api/unsubscribe, which starts a job over the chosen scan rows.
 *
 * @param app - Must already have the host and CSRF guards in front.
 * @param deps - Supplies the history and the job registry.
 * @param sessions - Holds the scan whose rows are updated as results come in.
 */
export function addUnsubscribeRoute(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { history, jobs } = deps;
  app.post("/api/unsubscribe", requireSignedIn(sessions), (req, res) => {
    const session = sessions.current;
    if (!session.scan) {
      refuse(res, "NO_SCAN");
      return;
    }
    const parsed = parseUnsubscribe(req.body, session.scan);
    if ("error" in parsed) {
      refuse(res, parsed.error);
      return;
    }
    const { subs, cleanup } = parsed;
    const rows = new Map(subs.map((sub) => [sub.sender, sub]));
    const jobDeps = sessions.jobDeps(session);
    const run = sessions.jobBody(session, async (ctl) => {
      let done = 0;
      ctl.setProgress(0, subs.length);
      await runUnsubscribe(subs, cleanup, {
        ...jobDeps,
        onResult: (r) => {
          const row = rows.get(r.sender);
          if (row) {
            row.status = statusFromResult(r);
            const last = history.get(r.sender);
            if (last) row.lastAttempt = last;
          }
          ctl.addResult(r);
          ctl.setProgress(++done, subs.length);
        },
      });
    });
    sendJobStart(res, jobs.start("unsubscribe", [...rows.keys()], run));
  });
}

/**
 * Adds POST /api/manual-done, for a sender the user unsubscribed from by hand.
 *
 * @param app - Must already have the host and CSRF guards in front.
 * @param deps - Supplies the history and the clock.
 * @param sessions - Holds the scan that the sender must be part of.
 */
export function addManualDoneRoute(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { history, now } = deps;
  app.post("/api/manual-done", requireSignedIn(sessions), async (req, res) => {
    const { scan } = sessions.current;
    if (!scan) {
      refuse(res, "NO_SCAN");
      return;
    }
    const { sender } = (req.body ?? {}) as { sender?: unknown };
    const row = scan.subscriptions.find((s) => s.sender === sender);
    if (!row) {
      refuse(res, "UNKNOWN_SENDER");
      return;
    }
    const entry: HistoryEntry = {
      outcome: "manual-done",
      method: "manual",
      at: now(),
      detail: "marked done by user",
    };
    const manualUrl = history.get(row.sender)?.manualUrl ?? row.targets.webUrl;
    if (manualUrl) entry.manualUrl = manualUrl;
    await history.set(row.sender, entry);
    row.status = "unsubscribed";
    row.lastAttempt = entry;
    res.json({ ok: true });
  });
}
