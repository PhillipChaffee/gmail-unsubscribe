import { useLayoutEffect, useRef, useState } from "react";
import type { CleanupMode, Method, Subscription } from "../../shared/types";

export interface ConfirmDialogProps {
  subs: Subscription[];
  onCancel: () => void;
  onConfirm: (cleanup: CleanupMode) => void;
}

/** One line per method, in §3.4's order and words. */
const METHOD_LINES: { method: Method; text: (n: number) => string }[] = [
  { method: "one-click", text: (n) => `${String(n)} by one-click` },
  {
    method: "mailto",
    text: (n) =>
      `${String(n)} by email: sends an unsubscribe email from your account`,
  },
  {
    method: "manual",
    text: (n) => `${String(n)} manual: you'll finish in your browser`,
  },
];

const CLEANUP_OPTIONS: { mode: CleanupMode; label: string }[] = [
  { mode: "leave", label: "Leave them" },
  { mode: "archive", label: "Archive" },
  { mode: "trash", label: "Move to Trash" },
];

/**
 * How many senders each method handles.
 * @param props - The list's only input.
 * @param props.subs - The senders about to be unsubscribed.
 * @returns One line per method that has any.
 */
function MethodCounts({ subs }: { subs: Subscription[] }) {
  return (
    <ul className="confirm-counts">
      {METHOD_LINES.map(({ method, text }) => {
        const n = subs.filter((s) => s.method === method).length;
        return n === 0 ? null : (
          <li key={method} data-testid={`confirm-count-${method}`}>
            {text(n)}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Warns when some of the addresses are used by several senders.
 * @param props - The warning's only input.
 * @param props.subs - The senders about to be unsubscribed.
 * @returns Nothing when each address has one sender.
 */
function SharedAddressNote({ subs }: { subs: Subscription[] }) {
  const shared = subs.filter((s) => s.otherNames).length;
  if (shared === 0) return null;
  return (
    <p className="confirm-note" data-testid="confirm-shared">
      {shared === 1 ? "1 address is" : `${String(shared)} addresses are`} used
      by several senders. The unsubscribe link comes from the newest email, so
      it may stop only some of that mail.
    </p>
  );
}

interface CleanupChoiceProps {
  value: CleanupMode;
  onChange: (mode: CleanupMode) => void;
}

/**
 * What to do with the emails already received.
 * @param props - The chosen mode and the handler of a new choice.
 * @returns One radio button per mode.
 */
function CleanupChoice(props: CleanupChoiceProps) {
  const { value, onChange } = props;
  return (
    <fieldset className="confirm-cleanup">
      <legend>Existing emails from these senders:</legend>
      <div className="confirm-options">
        {CLEANUP_OPTIONS.map(({ mode, label }) => (
          <label key={mode}>
            <input
              type="radio"
              name="cleanup"
              value={mode}
              data-testid={`cleanup-${mode}`}
              checked={value === mode}
              onChange={() => {
                onChange(mode);
              }}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The confirm dialog (§3.4): per-method counts and the cleanup choice, default Leave. It is the user
 * consent RFC 8058 requires before a one-click POST. A modal <dialog>, so Escape cancels and the page
 * behind it can't be used meanwhile.
 * @param props - The senders to confirm and the two ways out.
 * @returns The dialog, opened as it mounts.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { subs, onCancel, onConfirm } = props;
  const [cleanup, setCleanup] = useState<CleanupMode>("leave");
  const ref = useRef<HTMLDialogElement>(null);

  // A layout effect, so the cleanup's close() runs before React removes the element and focus goes back to the opener.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="confirm"
      data-testid="confirm-dialog"
      aria-labelledby="confirm-title"
      onCancel={(e) => {
        e.preventDefault(); // The parent closes it by unmounting
        onCancel();
      }}
    >
      <h2 id="confirm-title">
        Unsubscribe from {subs.length}{" "}
        {subs.length === 1 ? "sender" : "senders"}?
      </h2>
      <MethodCounts subs={subs} />
      <SharedAddressNote subs={subs} />
      <CleanupChoice value={cleanup} onChange={setCleanup} />
      <div className="confirm-actions">
        <button type="button" data-testid="confirm-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="button-primary"
          data-testid="confirm-submit"
          onClick={() => {
            onConfirm(cleanup);
          }}
        >
          Unsubscribe
        </button>
      </div>
    </dialog>
  );
}
