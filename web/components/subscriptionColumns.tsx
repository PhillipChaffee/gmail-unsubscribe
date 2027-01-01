import {
  createColumnHelper,
  type FilterFn,
  type SortingFn,
  type Table,
} from "@tanstack/react-table";
import type { Method, Subscription } from "../../shared/types";
import { formatReceived } from "../format";
import { StatusCell } from "./StatusCell";

const METHOD_LABEL: Record<Method, string> = {
  "one-click": "One-click",
  mailto: "Email",
  manual: "Manual",
};

const collator = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
});
const byText: SortingFn<Subscription> = (a, b, id) =>
  collator.compare(a.getValue<string>(id), b.getValue<string>(id));

/**
 * Case-insensitive substring match on name, address or latest subject (§3.3).
 * @param row - The row to test, read as a whole.
 * @param _columnId - Unused: the match isn't about one column.
 * @param query - The search as typed.
 * @returns Whether the row stays in the table.
 */
export const matchesSearch: FilterFn<Subscription> = (
  row,
  _columnId,
  query: string,
) => {
  const q = query.toLowerCase();
  const { name, sender, latestSubject } = row.original;
  return (
    name.toLowerCase().includes(q) ||
    sender.toLowerCase().includes(q) ||
    latestSubject.toLowerCase().includes(q)
  );
};

/**
 * The header checkbox: checked for all selectable rows, indeterminate for some.
 * @param props - What the table library passes on.
 * @param props.table - The table whose filtered rows it covers.
 * @returns A checkbox, disabled when there is nothing to select.
 */
function SelectAll({ table }: { table: Table<Subscription> }) {
  const selectable = table
    .getFilteredRowModel()
    .rows.filter((r) => r.getCanSelect());
  const selected = selectable.filter((r) => r.getIsSelected()).length;
  const all = selected > 0 && selected === selectable.length;
  return (
    <input
      type="checkbox"
      data-testid="select-all"
      aria-label="Select all shown senders"
      checked={all}
      disabled={selectable.length === 0}
      ref={(el) => {
        if (el) el.indeterminate = selected > 0 && !all;
      }}
      // React Table v8 applies this to the rows that pass the current filter.
      onChange={table.getToggleAllRowsSelectedHandler()}
    />
  );
}

/**
 * The name over the address, or the address alone for a sender without a name.
 * @param props - What the row holds.
 * @param props.sub - The sender to describe.
 * @returns Both lines, each with its full text as the title.
 */
function SenderCell({ sub }: { sub: Subscription }) {
  return (
    <div className="sender-cell">
      <span className="sender-name" title={sub.name || sub.sender}>
        {sub.name || sub.sender}
      </span>
      {sub.name && (
        <span className="sender-address" title={sub.sender}>
          {sub.sender}
        </span>
      )}
    </div>
  );
}

const col = createColumnHelper<Subscription>();

// The table library renders cell functions as components. These never change, so their inputs never remount.
const SCAN_COLUMNS = [
  col.display({
    id: "select",
    header: ({ table }) => <SelectAll table={table} />,
    cell: ({ row }) => (
      <input
        type="checkbox"
        data-testid="row-checkbox"
        aria-label={`Select ${row.original.sender}`}
        checked={row.getIsSelected()}
        disabled={!row.getCanSelect()}
        onChange={row.getToggleSelectedHandler()}
      />
    ),
  }),
  col.accessor((r) => r.name || r.sender, {
    id: "sender",
    header: "Sender",
    sortingFn: byText,
    cell: ({ row }) => <SenderCell sub={row.original} />,
  }),
  col.accessor("count", { header: "Emails (30d)" }),
  col.accessor("lastReceived", {
    header: "Last received",
    cell: ({ getValue }) => (
      <span title={new Date(getValue()).toLocaleString()}>
        {formatReceived(getValue(), Date.now())}
      </span>
    ),
  }),
  col.accessor("latestSubject", {
    header: "Latest subject",
    sortingFn: byText,
    cell: ({ getValue }) => (
      <span className="subject" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  col.accessor((r) => METHOD_LABEL[r.method], {
    id: "method",
    header: "Method",
    cell: ({ row, getValue }) => (
      <span
        className={`badge badge-${row.original.method}`}
        data-testid="method-badge"
      >
        {getValue()}
      </span>
    ),
  }),
];

/**
 * The table's columns (§3.3). Memoize the result: new columns remount the Status cells.
 * @param pending - Senders in a running job, shown as "Unsubscribing…".
 * @param onManualDone - Called with the sender the user marks done.
 * @returns All columns, from left to right.
 */
export function subscriptionColumns(
  pending: ReadonlySet<string>,
  onManualDone: (sender: string) => void,
) {
  return [
    ...SCAN_COLUMNS,
    col.accessor("status", {
      header: "Status",
      cell: ({ row }) => (
        <StatusCell
          sub={row.original}
          pending={pending.has(row.id)}
          onManualDone={onManualDone}
        />
      ),
    }),
  ];
}
