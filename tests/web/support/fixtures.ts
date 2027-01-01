import type {
  Job,
  SenderResult,
  StatusResponse,
  Subscription,
} from "../../../shared/types";

/**
 * An active one-click subscription, named after its sender's local part.
 * @param sender - The address that identifies the row.
 * @param overrides - Fields that differ from that default.
 * @returns The row as `/api/scan/latest` lists it.
 */
export function subscription(
  sender: string,
  overrides: Partial<Subscription> = {},
): Subscription {
  return {
    sender,
    name: sender.split("@")[0] ?? sender,
    count: 1,
    lastReceived: 0,
    latestSubject: `News from ${sender}`,
    method: "one-click",
    targets: {},
    status: "active",
    ...overrides,
  };
}

/**
 * A one-click sender that answered 200.
 * @param sender - The address the result is about.
 * @param overrides - Fields that differ from that default.
 * @returns The result as a job reports it.
 */
export function unsubscribed(
  sender: string,
  overrides: Partial<SenderResult> = {},
): SenderResult {
  return {
    sender,
    outcome: "unsubscribed",
    methodUsed: "one-click",
    detail: "HTTP 200",
    ...overrides,
  };
}

/**
 * A sender the user has to finish in the browser.
 * @param sender - The address the result is about.
 * @returns The result as a job reports it, with its link.
 */
export function needsYou(sender: string): SenderResult {
  return {
    sender,
    outcome: "manual",
    methodUsed: "manual",
    detail: "no automatic unsubscribe method",
    manualUrl: `https://${sender.split("@")[1] ?? sender}/unsubscribe`,
  };
}

/**
 * A running scan unless told otherwise.
 * @param id - The id the page polls.
 * @param overrides - Fields that differ from that default.
 * @returns The job as `/api/jobs/:id` reports it.
 */
export function job(id: string, overrides: Partial<Job> = {}): Job {
  return {
    id,
    kind: "scan",
    state: "running",
    progress: { done: 0, total: 0 },
    results: [],
    senders: [],
    startedAt: 0,
    ...overrides,
  };
}

/** A configured server with a signed-in account and a scan in memory. */
export const SIGNED_IN: StatusResponse = {
  configured: true,
  signedIn: true,
  demo: false,
  email: "me@example.com",
  hasScan: true,
};
