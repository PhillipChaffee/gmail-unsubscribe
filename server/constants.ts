export const SCAN_QUERY = "unsubscribe newer_than:30d";
/** 48 hours: a list may keep sending for two days after an unsubscribe before the row says so. */
export const STILL_SENDING_GRACE_MS = 172_800_000;
export const SCAN_CONCURRENCY = 8;
export const UNSUB_CONCURRENCY = 4;
export const ONE_CLICK_TIMEOUT_MS = 10_000;
export const USER_AGENT = "gmail-bulk-unsubscribe/1.0";
/** Backoff starts at 1 s and is capped at 1 min, Gmail's quota window; maxWaitMs spans several windows. */
export const RETRY = {
  baseMs: 1_000,
  factor: 2,
  capMs: 60_000,
  maxAttempts: 5,
  maxWaitMs: 300_000,
  spreadMs: 1_000,
} as const;
/** The page waits for the account email, so it gives up on a limit early. */
export const PROFILE_MAX_WAIT_MS = 5_000;
/** Per one-click request: how long a sender's "try later" is worth waiting for. */
export const ONE_CLICK_MAX_WAIT_MS = 30_000;
/** 10 minutes to finish Google's consent screen. */
export const OAUTH_STATE_TTL_MS = 600_000;
export const MAX_FINISHED_JOBS = 20;
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
