import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type Header,
  type SortingState,
  type Table,
} from "@tanstack/react-table";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { Subscription } from "../../shared/types";
import { matchesSearch, subscriptionColumns } from "./subscriptionColumns";

export interface SubscriptionTableProps {
  rows: Subscription[];
  /** Senders whose status was `unsubscribed` when the scan loaded (§3.3 Show unsubscribed). */
  hiddenAtLoad: ReadonlySet<string>;
  showUnsubscribed: boolean;
  /** Senders in a running job: shown as "Unsubscribing…" and not selectable. */
  pending: ReadonlySet<string>;
  selection: Record<string, boolean>;
  onSelectionChange: (s: Record<string, boolean>) => void;
  globalFilter: string;
  /** Selected rows that pass the search: the only rows an unsubscribe may act on (Review Focus 5). */
  onVisibleSelectedChange: (senders: string[]) => void;
  onManualDone: (sender: string) => void;
}

const SORT_ARROW = { asc: "▲", desc: "▼" } as const;
const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

/**
 * Reports the selected rows that pass the search, each time that list changes.
 * @param table - The table after this render's filter and selection.
 * @param onChange - Gets their senders, in table order.
 */
function useVisibleSelected(
  table: Table<Subscription>,
  onChange: (senders: string[]) => void,
): void {
  const visibleSelected = table
    .getFilteredRowModel()
    .rows.filter((r) => r.getIsSelected() && r.getCanSelect())
    .map((r) => r.id);
  const emitVisibleSelected = useEffectEvent(() => {
    onChange(visibleSelected);
  });
  // Keyed by content, not identity: the array is rebuilt on every render.
  const visibleSelectedKey = visibleSelected.join("\n");
  useEffect(() => {
    emitVisibleSelected();
  }, [visibleSelectedKey]);
}

/**
 * One column's heading, a sort button where the column can be sorted.
 * @param props - What the table library passes on.
 * @param props.header - The heading and the column it belongs to.
 * @returns A header cell that also tells assistive tech the sort order.
 */
function HeaderCell({ header }: { header: Header<Subscription, unknown> }) {
  const { column } = header;
  const label = flexRender(column.columnDef.header, header.getContext());
  const className = `col-${column.id}`;
  if (!column.getCanSort()) return <th className={className}>{label}</th>;

  const sorted = column.getIsSorted();
  return (
    <th className={className} aria-sort={sorted ? ARIA_SORT[sorted] : "none"}>
      <button
        type="button"
        className="sort"
        data-testid={`sort-${column.id}`}
        onClick={column.getToggleSortingHandler()}
      >
        {label}
        <span className="sort-arrow" aria-hidden="true">
          {sorted ? SORT_ARROW[sorted] : ""}
        </span>
      </button>
    </th>
  );
}

interface BodyProps {
  table: Table<Subscription>;
  empty: string;
}

/**
 * The shown rows, or the reason there are none.
 * @param props - The table, and the text for when it shows no row.
 * @returns The table's body.
 */
function Body(props: BodyProps) {
  const { table, empty } = props;
  const shown = table.getRowModel().rows;
  return (
    <tbody>
      {shown.map((row) => (
        <tr
          key={row.id}
          data-testid="row"
          data-sender={row.id}
          className={row.getIsSelected() ? "selected" : undefined}
        >
          {row.getVisibleCells().map((cell) => (
            <td key={cell.id} className={`col-${cell.column.id}`}>
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          ))}
        </tr>
      ))}
      {shown.length === 0 && (
        <tr>
          <td className="empty" colSpan={table.getAllColumns().length}>
            {empty}
          </td>
        </tr>
      )}
    </tbody>
  );
}

/**
 * Why the table would be empty: the first step that left no rows.
 * @param rows - Every sender the scan found.
 * @param data - The senders left after hiding the unsubscribed ones.
 * @returns The sentence to show in place of rows.
 */
function emptyReason(rows: Subscription[], data: Subscription[]): string {
  if (rows.length === 0) return "No subscriptions found in the last 30 days.";
  if (data.length === 0)
    return "Every sender here is already unsubscribed. Turn on Show unsubscribed to see them.";
  return "No senders match the search.";
}

/**
 * The subscriptions found by the scan (§3.3), sorted by email count at first.
 * @param props - The rows, what to show of them, and the selection the page owns.
 * @returns The table, with one row per shown sender.
 */
export function SubscriptionTable(props: SubscriptionTableProps) {
  const { rows, hiddenAtLoad, showUnsubscribed, pending } = props;
  const { selection, globalFilter, onSelectionChange, onManualDone } = props;
  const [sorting, setSorting] = useState<SortingState>([
    { id: "count", desc: true },
  ]);
  const data = useMemo(
    () =>
      showUnsubscribed ? rows : rows.filter((r) => !hiddenAtLoad.has(r.sender)),
    [rows, hiddenAtLoad, showUnsubscribed],
  );
  const columns = useMemo(
    () => subscriptionColumns(pending, onManualDone),
    [pending, onManualDone],
  );
  const table = useReactTable({
    data,
    columns,
    state: { sorting, rowSelection: selection, globalFilter },
    getRowId: (r) => r.sender,
    onSortingChange: setSorting,
    onRowSelectionChange: (updater) => {
      onSelectionChange(
        typeof updater === "function" ? updater(selection) : updater,
      );
    },
    enableRowSelection: (row) => !pending.has(row.id),
    enableSortingRemoval: false,
    globalFilterFn: matchesSearch,
    // The filter reads the whole row, so it only needs to run once per row.
    getColumnCanGlobalFilter: (column) => column.id === "sender",
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });
  useVisibleSelected(table, props.onVisibleSelectedChange);

  return (
    <div className="table-wrap">
      <table className="subscriptions" data-testid="subscriptions-table">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <HeaderCell key={header.id} header={header} />
              ))}
            </tr>
          ))}
        </thead>
        <Body table={table} empty={emptyReason(rows, data)} />
      </table>
    </div>
  );
}
