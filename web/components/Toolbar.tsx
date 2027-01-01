/** The page owns every value; the toolbar only reports changes. */
export interface ToolbarProps {
  globalFilter: string;
  onSearch: (text: string) => void;
  showUnsubscribed: boolean;
  onShowUnsubscribed: (show: boolean) => void;
  /** How many senders an unsubscribe would act on. */
  selectedCount: number;
  /** A job is running: no unsubscribe until it finishes. */
  busy: boolean;
  onUnsubscribe: () => void;
}

/**
 * The controls above the table: search, Show unsubscribed and the unsubscribe button.
 * @param props - The values they show and the handlers of their changes.
 * @returns One bar of controls.
 */
export function Toolbar(props: ToolbarProps) {
  const { globalFilter, showUnsubscribed, selectedCount, busy } = props;
  return (
    <div className="toolbar">
      <input
        type="search"
        className="search"
        data-testid="search-input"
        placeholder="Search by name, address or subject"
        aria-label="Search senders"
        value={globalFilter}
        onChange={(e) => {
          props.onSearch(e.target.value);
        }}
      />
      <label className="toggle">
        <input
          type="checkbox"
          data-testid="show-unsubscribed"
          checked={showUnsubscribed}
          onChange={(e) => {
            props.onShowUnsubscribed(e.target.checked);
          }}
        />
        Show unsubscribed
      </label>
      <button
        type="button"
        className="button-primary"
        data-testid="unsubscribe-button"
        disabled={selectedCount === 0 || busy}
        onClick={props.onUnsubscribe}
      >
        Unsubscribe from {selectedCount} selected
      </button>
    </div>
  );
}
