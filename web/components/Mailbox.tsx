import type { StatusResponse, Subscription } from "../../shared/types";
import { isBusy } from "../session/state";
import type { Session } from "../session/useSession";
import { ConfirmDialog } from "./ConfirmDialog";
import { Header } from "./Header";
import { ResultsPanel } from "./ResultsPanel";
import { SubscriptionTable } from "./SubscriptionTable";
import { Toolbar } from "./Toolbar";

interface SubscriptionsProps {
  session: Session;
  rows: Subscription[];
}

/**
 * The loaded scan: the toolbar and the table it controls.
 * @param props - The session, with its rows known to be loaded.
 * @returns Both, with the unsubscribe limited to what the search shows.
 */
function Subscriptions(props: SubscriptionsProps) {
  const { session, rows } = props;
  const { state, setView, controller } = session;
  const { view } = state;
  return (
    <>
      <Toolbar
        globalFilter={view.globalFilter}
        onSearch={(globalFilter) => {
          setView({ globalFilter });
        }}
        showUnsubscribed={view.showUnsubscribed}
        onShowUnsubscribed={(showUnsubscribed) => {
          setView({ showUnsubscribed });
        }}
        selectedCount={view.visibleSelected.length}
        busy={isBusy(state)}
        // Only the selected rows the search still shows (Review Focus 5).
        onUnsubscribe={() => {
          setView({
            confirming: rows.filter((r) =>
              view.visibleSelected.includes(r.sender),
            ),
          });
        }}
      />
      <SubscriptionTable
        rows={rows}
        hiddenAtLoad={state.hiddenAtLoad}
        showUnsubscribed={view.showUnsubscribed}
        pending={state.pending}
        selection={view.selection}
        onSelectionChange={(selection) => {
          setView({ selection });
        }}
        globalFilter={view.globalFilter}
        onVisibleSelectedChange={(visibleSelected) => {
          setView({ visibleSelected });
        }}
        onManualDone={controller.markDone}
      />
    </>
  );
}

/** What the signed-in page needs. */
export interface MailboxProps {
  session: Session;
  /** The session's status, known to be signed in. */
  status: StatusResponse;
}

/**
 * The signed-in page: the header, the notices, and the scan once there is one.
 * @param props - The session to show and control.
 * @returns The whole page.
 */
export function Mailbox(props: MailboxProps) {
  const { session, status } = props;
  const { state, setView, controller } = session;
  const { job, error, results, rows } = state;
  const { confirming } = state.view;
  return (
    <div className="app">
      {status.demo && (
        <div className="demo-banner" data-testid="demo-banner">
          Demo mode: fake mailbox
        </div>
      )}
      <Header
        email={status.email}
        busy={isBusy(state)}
        scanProgress={job?.kind === "scan" ? job.progress : null}
        waitMs={job?.waitMs ?? 0}
        skipped={state.skipped}
        restarted={state.restarted}
        onRescan={controller.rescan}
        onSignOut={controller.signOut}
      />
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {results && (
        <ResultsPanel
          results={results}
          onManualDone={controller.markDone}
          onDismiss={session.dismissResults}
        />
      )}
      {rows && <Subscriptions session={session} rows={rows} />}
      {confirming && (
        <ConfirmDialog
          subs={confirming}
          onCancel={() => {
            setView({ confirming: null });
          }}
          onConfirm={(cleanup) => {
            controller.unsubscribe(confirming, cleanup);
          }}
        />
      )}
    </div>
  );
}
