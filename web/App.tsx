import { Mailbox } from "./components/Mailbox";
import { SetupNotice } from "./components/SetupNotice";
import { SignIn } from "./components/SignIn";
import { useSession } from "./session/useSession";

/**
 * The app shell (§3): setup, sign-in, or the signed-in header and subscriptions table.
 * @returns The screen for the status the server last reported.
 */
export function App() {
  const session = useSession();
  const { status, error } = session.state;
  if (!status) {
    return (
      <main className="screen">
        {error ? (
          <p className="notice notice-error" role="alert">
            Couldn't reach the server: {error}
          </p>
        ) : (
          <p>Loading…</p>
        )}
      </main>
    );
  }
  if (!status.configured) return <SetupNotice />;
  if (!status.signedIn)
    return <SignIn expired={status.authError === "expired"} />;
  return <Mailbox session={session} status={status} />;
}
