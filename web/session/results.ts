import { statusFromResult } from "../../shared/status";
import type {
  HistoryEntry,
  SenderResult,
  Subscription,
} from "../../shared/types";

const ENTRY_OUTCOME: Record<SenderResult["outcome"], HistoryEntry["outcome"]> =
  {
    unsubscribed: "unsubscribed",
    manual: "manual-pending",
    failed: "failed",
  };

/**
 * Rows after senders finished, matching what the server records (§8 steps 2 and 4): the new status, and
 * the attempt the Status cell reads its failure reason and manual link from.
 * @param rows - The table before these results.
 * @param results - Only the results not applied yet.
 * @param at - When they arrived, in epoch milliseconds.
 * @returns New rows; senders without a result keep their row object.
 */
export function applyResults(
  rows: Subscription[],
  results: SenderResult[],
  at: number,
): Subscription[] {
  const bySender = new Map(results.map((r) => [r.sender, r]));
  return rows.map((row) => {
    const r = bySender.get(row.sender);
    if (!r) return row;
    const lastAttempt: HistoryEntry = {
      outcome: ENTRY_OUTCOME[r.outcome],
      at,
      detail: r.detail,
    };
    if (r.methodUsed) lastAttempt.method = r.methodUsed;
    if (r.manualUrl) lastAttempt.manualUrl = r.manualUrl;
    return { ...row, status: statusFromResult(r), lastAttempt };
  });
}

/**
 * A manual result after Mark done: it counts as unsubscribed, as the server now records it.
 * @param result - The result the user finished in the browser.
 * @returns Its replacement, without the link it no longer needs.
 */
export function markedDone(result: SenderResult): SenderResult {
  const done: SenderResult = {
    ...result,
    outcome: "unsubscribed",
    detail: "marked done by user",
  };
  delete done.manualUrl;
  return done;
}
