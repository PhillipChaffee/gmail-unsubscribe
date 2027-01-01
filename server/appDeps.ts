import type { GoogleAuth } from "./auth/google";
import type { AppConfig } from "./config";
import type { GmailClient } from "./gmail/types";
import type { JobRegistry } from "./jobs";
import type { HistoryStore } from "./store/history";
import type { MethodOutcome } from "./unsub/methods";
import type { UrlCheck } from "./unsub/urlPolicy";

export interface AppDeps {
  config: AppConfig;
  gmail: GmailClient;
  /** Undefined in demo mode and when OAuth isn't configured. */
  auth: GoogleAuth | undefined;
  history: HistoryStore;
  jobs: JobRegistry;
  checkUrl: (url: string) => Promise<UrlCheck>;
  postOneClick: (url: string) => Promise<MethodOutcome>;
  now: () => number;
  /** Demo only: reseeds the fake mailbox. */
  demoReset?: () => Promise<void>;
}
