import type {
  HistoryEntry,
  ScanResult,
  Status,
  Subscription,
} from "../../shared/types";
import {
  SCAN_CONCURRENCY,
  SCAN_QUERY,
  STILL_SENDING_GRACE_MS,
} from "../constants";
import {
  AuthExpiredError,
  type GmailClient,
  type MessageMeta,
} from "../gmail/types";
import type { HistoryStore } from "../store/history";
import { mapLimit } from "../util/pool";
import { analyzeMessage, type AnalyzedMessage } from "./headers";

/**
 * §7.3: a row's status from the sender's latest history entry.
 *
 * @param lastReceived - Date of the sender's newest mail, in epoch milliseconds.
 * @param entry - Undefined when the user never tried to unsubscribe from this sender.
 * @returns `still-sending` when mail kept coming past the grace period after an unsubscribe.
 */
export function deriveStatus(
  lastReceived: number,
  entry: HistoryEntry | undefined,
): Status {
  if (!entry) return "active";
  switch (entry.outcome) {
    case "failed":
      return "failed";
    case "manual-pending":
      return "manual";
    case "unsubscribed":
    case "manual-done":
      return lastReceived > entry.at + STILL_SENDING_GRACE_MS
        ? "still-sending"
        : "unsubscribed";
  }
}

/**
 * The names besides `name` that an address sends under. Case doesn't make a new name.
 *
 * @param name - The one already shown for the address.
 * @param messages - All of the address's messages, in any order.
 * @returns Distinct names, newest first; empty when the address has one user.
 */
function otherNames(name: string, messages: AnalyzedMessage[]): string[] {
  const others = new Map<string, string>();
  for (const m of messages.toSorted(
    (a, b) => b.internalDate - a.internalDate,
  )) {
    const key = m.name.toLowerCase();
    if (key && key !== name.toLowerCase() && !others.has(key))
      others.set(key, m.name);
  }
  return [...others.values()];
}

interface SenderGroup {
  newest: AnalyzedMessage;
  messages: AnalyzedMessage[];
}

/**
 * The row for one address. Its newest message decides everything but the count and the other names.
 *
 * @param group - The address's messages from the scan.
 * @param lastAttempt - The address's latest history entry, if it has one.
 * @returns A row that leaves out the optional fields it has no value for.
 */
function toSubscription(
  group: SenderGroup,
  lastAttempt: HistoryEntry | undefined,
): Subscription {
  const { newest, messages } = group;
  const sub: Subscription = {
    sender: newest.sender,
    name: newest.name,
    count: messages.length,
    lastReceived: newest.internalDate,
    latestSubject: newest.subject,
    method: newest.method,
    targets: newest.targets,
    status: deriveStatus(newest.internalDate, lastAttempt),
  };
  const others = otherNames(newest.name, messages);
  if (others.length > 0) sub.otherNames = others;
  if (lastAttempt) sub.lastAttempt = lastAttempt;
  return sub;
}

export interface ScanDeps {
  gmail: GmailClient;
  history: HistoryStore;
  now?: () => number;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * §7.1: list → fetch metadata → group by sender → derive status from history.
 *
 * @param deps - `onProgress` also counts messages that could not be read.
 * @returns One row per sender, most mail first. `skipped` counts the unreadable messages.
 */
export async function scanMailbox(deps: ScanDeps): Promise<ScanResult> {
  const { gmail, history, onProgress } = deps;
  const ids = await gmail.listMessageIds(SCAN_QUERY);

  let done = 0;
  let authError: AuthExpiredError | undefined;
  const settled = await mapLimit(
    ids,
    deps.concurrency ?? SCAN_CONCURRENCY,
    async (id): Promise<MessageMeta> => {
      // The scan fails anyway; don't spend a request (and a doomed token refresh) per remaining id.
      if (authError) throw authError;
      try {
        return await gmail.getMessageMetadata(id);
      } catch (err) {
        if (err instanceof AuthExpiredError) authError ??= err;
        throw err;
      } finally {
        onProgress?.(++done, ids.length);
      }
    },
  );
  if (authError) throw authError;

  let skipped = 0;
  const groups = new Map<string, SenderGroup>();
  for (const result of settled) {
    if (result.status === "rejected") {
      skipped++;
      continue;
    }
    const msg = analyzeMessage(result.value);
    if (!msg) continue;
    const group = groups.get(msg.sender);
    if (!group) {
      groups.set(msg.sender, { newest: msg, messages: [msg] });
      continue;
    }
    group.messages.push(msg);
    if (msg.internalDate > group.newest.internalDate) group.newest = msg;
  }

  const subscriptions = [...groups.values()].map((group) =>
    toSubscription(group, history.get(group.newest.sender)),
  );
  subscriptions.sort(
    (a, b) => b.count - a.count || b.lastReceived - a.lastReceived,
  );

  return { scannedAt: (deps.now ?? Date.now)(), subscriptions, skipped };
}
