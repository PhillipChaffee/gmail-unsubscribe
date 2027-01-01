export const SCAN_QUERY = "unsubscribe newer_than:30d";
/** 48 hours: a list may keep sending for two days after an unsubscribe before the row says so. */
export const STILL_SENDING_GRACE_MS = 172_800_000;
export const SCAN_CONCURRENCY = 8;
export const UNSUB_CONCURRENCY = 4;
export const ONE_CLICK_TIMEOUT_MS = 10_000;
export const USER_AGENT = "gmail-bulk-unsubscribe/1.0";
/** Exponential backoff with full jitter. */
export const RETRY = {
  baseMs: 500,
  factor: 2,
  maxAttempts: 5,
  capMs: 16_000,
} as const;
/** 10 minutes to finish Google's consent screen. */
export const OAUTH_STATE_TTL_MS = 600_000;
export const MAX_FINISHED_JOBS = 20;
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
