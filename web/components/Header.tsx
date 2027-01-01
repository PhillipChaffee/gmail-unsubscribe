import type { Job } from "../../shared/types";
import { ScanProgress } from "./ScanProgress";

export interface HeaderProps {
  email?: string | undefined;
  /** A job is running: no rescan until it finishes. */
  busy: boolean;
  /** Progress of the running scan, if one is running. */
  scanProgress: Job["progress"] | null;
  /** How much longer the running job waits for a Gmail limit, in ms; 0 when it doesn't. */
  waitMs: number;
  /** Emails the last scan couldn't read (§10). */
  skipped: number;
  /** A followed job vanished (404): the server restarted (§10). */
  restarted: boolean;
  onRescan: () => void;
  onSignOut: () => void;
}

/** Shorter waits come and go between polls while the job keeps moving, so a notice would only flicker. */
const MIN_SHOWN_WAIT_MS = 1_500;
const SECOND_MS = 1_000;

/**
 * The signed-in header (§3.2) and the scan notices under it.
 * @param props - The account, the scan's state and the two actions.
 * @returns Only the notices that apply.
 */
export function Header(props: HeaderProps) {
  const { email, busy, scanProgress, waitMs, skipped, restarted } = props;
  const { onRescan, onSignOut } = props;
  return (
    <header className="header">
      <div className="header-bar">
        <h1>Gmail Bulk Unsubscribe</h1>
        <div className="header-account">
          {email && (
            <span className="account-email" data-testid="account-email">
              {email}
            </span>
          )}
          <button
            type="button"
            data-testid="rescan-button"
            onClick={onRescan}
            disabled={busy}
          >
            Rescan
          </button>
          <button
            type="button"
            data-testid="signout-button"
            onClick={onSignOut}
          >
            Sign out
          </button>
        </div>
      </div>
      {scanProgress && <ScanProgress progress={scanProgress} />}
      {waitMs >= MIN_SHOWN_WAIT_MS && (
        <p className="notice" data-testid="gmail-wait-notice">
          Waiting for Gmail's per-minute limit. Continues in about{" "}
          {Math.ceil(waitMs / SECOND_MS)} s.
        </p>
      )}
      {skipped > 0 && (
        <p className="notice notice-warn" data-testid="skipped-notice">
          {skipped} emails couldn't be read
        </p>
      )}
      {restarted && (
        <p className="notice notice-warn" data-testid="restart-notice">
          The server restarted, rescan to continue.
        </p>
      )}
    </header>
  );
}
