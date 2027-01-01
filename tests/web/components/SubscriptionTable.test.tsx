// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SubscriptionTable,
  type SubscriptionTableProps,
} from "../../../web/components/SubscriptionTable";
import { subscription } from "../support/fixtures";
import { row, shownSenders } from "../support/page";

const ANN = "ann@x.com";
const BOB = "bob@x.com";
const CAT = "cat@x.com";
const NONE: ReadonlySet<string> = new Set();

const ROWS = [
  subscription(ANN, { count: 2, latestSubject: "Zebra facts" }),
  subscription(BOB, { count: 30, name: "", method: "mailto" }),
  subscription(CAT, { count: 7, name: "Ålesund Cats", method: "manual" }),
];

const onVisibleSelectedChange = vi.fn<(senders: string[]) => void>();
const onManualDone = vi.fn<(sender: string) => void>();

/**
 * Holds the selection, as the page does.
 * @param props - What differs from a plain table of all rows.
 * @returns The table under test.
 */
function Harness(props: Partial<SubscriptionTableProps>) {
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  return (
    <SubscriptionTable
      rows={ROWS}
      hiddenAtLoad={NONE}
      showUnsubscribed={false}
      pending={NONE}
      selection={selection}
      onSelectionChange={setSelection}
      globalFilter=""
      onVisibleSelectedChange={onVisibleSelectedChange}
      onManualDone={onManualDone}
      {...props}
    />
  );
}

const ariaSorts = () =>
  screen.getAllByRole("columnheader").map((th) => th.getAttribute("aria-sort"));
const selectAll = () => screen.getByTestId<HTMLInputElement>("select-all");
const checkbox = (sender: string) =>
  screen.getByLabelText<HTMLInputElement>(`Select ${sender}`);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("sorting", () => {
  it("starts with the most emails first and says so to assistive tech", () => {
    render(<Harness />);
    expect(shownSenders()).toEqual([BOB, CAT, ANN]);
    expect(ariaSorts()).toEqual([
      null,
      "none",
      "descending",
      "none",
      "none",
      "none",
      "none",
    ]);
  });

  it("sorts names alphabetically, by address when unnamed, and toggles", () => {
    render(<Harness />);
    const header = screen.getByTestId("sort-sender");
    fireEvent.click(header);
    expect(shownSenders()).toEqual([CAT, ANN, BOB]);
    expect(header.textContent).toBe("Sender▲");
    fireEvent.click(header);
    expect(shownSenders()).toEqual([BOB, ANN, CAT]);
    fireEvent.click(header);
    expect(shownSenders()).toEqual([CAT, ANN, BOB]);
  });
});

describe("cells", () => {
  it("shows a name with its address, or the address alone", () => {
    render(<Harness />);
    expect(row(CAT).getByText("Ålesund Cats")).toBeDefined();
    expect(row(CAT).getByText(CAT)).toBeDefined();
    expect(row(BOB).getAllByText(BOB)).toHaveLength(1);
  });

  it("shows a shared address with everyone who uses it, and finds it by any name", () => {
    const shared = subscription(CAT, { name: "Ana", otherNames: ["Ben Ode"] });
    render(<Harness rows={[...ROWS, shared]} globalFilter=" ben ode " />);
    expect(shownSenders()).toEqual([CAT]);
    expect(row(CAT).getByText(CAT)).toBeDefined();
    expect(row(CAT).getByText("Used by Ana, Ben Ode")).toBeDefined();
  });

  it("labels the unsubscribe method", () => {
    render(<Harness />);
    const badge = (sender: string) =>
      row(sender).getByTestId("method-badge").textContent;
    expect([ANN, BOB, CAT].map(badge)).toEqual([
      "One-click",
      "Email",
      "Manual",
    ]);
  });

  it("shows when the last email arrived, relative to today", () => {
    const rows = [subscription(ANN, { lastReceived: Date.now() })];
    render(<Harness rows={rows} />);
    expect(row(ANN).getByText("Today")).toBeDefined();
  });
});

describe("selection", () => {
  it("selects all rows the search shows, and only those", () => {
    const { rerender } = render(<Harness globalFilter="ZEBRA" />);
    expect(shownSenders()).toEqual([ANN]);
    fireEvent.click(selectAll());
    expect(onVisibleSelectedChange).toHaveBeenLastCalledWith([ANN]);

    rerender(<Harness />);
    expect(checkbox(ANN).checked).toBe(true);
    expect(checkbox(BOB).checked).toBe(false);
    expect(selectAll().checked).toBe(false);
    expect(selectAll().indeterminate).toBe(true);

    fireEvent.click(selectAll());
    expect(selectAll().checked).toBe(true);
    expect(selectAll().indeterminate).toBe(false);
  });

  it("reports a selected row the search hides as no longer visible", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(checkbox(ANN));
    expect(onVisibleSelectedChange).toHaveBeenLastCalledWith([ANN]);
    rerender(<Harness globalFilter="bob" />);
    expect(onVisibleSelectedChange).toHaveBeenLastCalledWith([]);
  });

  it("leaves out senders of the running job", () => {
    render(<Harness pending={new Set([ANN])} />);
    expect(checkbox(ANN).disabled).toBe(true);
    expect(row(ANN).getByText("Unsubscribing…")).toBeDefined();
    fireEvent.click(selectAll());
    expect(onVisibleSelectedChange).toHaveBeenLastCalledWith([BOB, CAT]);
  });

  it("drops a selected row once a job works on it", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(checkbox(ANN));
    fireEvent.click(checkbox(BOB));
    rerender(<Harness pending={new Set([ANN])} />);
    expect(onVisibleSelectedChange).toHaveBeenLastCalledWith([BOB]);
  });
});

it("keeps the focus where it is when a row is ticked", () => {
  render(<Harness rows={[subscription(CAT, { status: "manual" })]} />);
  checkbox(CAT).focus();
  fireEvent.click(checkbox(CAT));
  expect(document.activeElement).toBe(checkbox(CAT));

  row(CAT).getByText("Mark done").focus();
  fireEvent.click(checkbox(CAT));
  expect(document.activeElement).toBe(row(CAT).getByText("Mark done"));
});

describe("an empty table says why", () => {
  it("when the scan found nothing", () => {
    render(<Harness rows={[]} />);
    expect(
      screen.getByText("No subscriptions found in the last 30 days."),
    ).toBeDefined();
    expect(selectAll().disabled).toBe(true);
  });

  it("when every sender was unsubscribed before", () => {
    const hiddenAtLoad = new Set([ANN, BOB, CAT]);
    const { rerender } = render(<Harness hiddenAtLoad={hiddenAtLoad} />);
    expect(
      screen.getByText(
        "Every sender here is already unsubscribed. Turn on Show unsubscribed to see them.",
      ),
    ).toBeDefined();
    rerender(<Harness hiddenAtLoad={hiddenAtLoad} showUnsubscribed />);
    expect(shownSenders()).toHaveLength(ROWS.length);
  });

  it("when the search matches no one", () => {
    render(<Harness globalFilter="nobody" />);
    expect(screen.getByText("No senders match the search.")).toBeDefined();
  });
});

it("reports Mark done with the row's sender", () => {
  render(<Harness rows={[subscription(CAT, { status: "manual" })]} />);
  fireEvent.click(row(CAT).getByText("Mark done"));
  expect(onManualDone).toHaveBeenCalledExactlyOnceWith(CAT);
});
