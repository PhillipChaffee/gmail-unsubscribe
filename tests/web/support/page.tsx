import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../../../web/App";
import { stubDialogMethods } from "./dialog";
import { FakeServer } from "./fakeServer";

const POLL_MS = 500;

/**
 * A fake server and a fake clock for one test.
 * @returns The server, signed in and holding no scan yet.
 */
export function setUpPage(): FakeServer {
  vi.useFakeTimers();
  stubDialogMethods();
  return new FakeServer();
}

/** Unmounts the page and restores the real clock and `fetch`. */
export function tearDownPage(): void {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/** Lets every answer that needs no waiting arrive and render. */
export async function settle(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(0));
}

/** Waits for the next poll of the followed job and its effects. */
export async function nextPoll(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
}

/** Opens the app and waits until it has nothing left to load. */
export async function openApp(): Promise<void> {
  render(<App />);
  await settle();
}

/**
 * Clicks the element and lets the page react.
 * @param element - What the user clicks.
 */
export async function click(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await settle();
}

/**
 * Lists the table from top to bottom.
 * @returns The address of each row.
 */
export function shownSenders(): (string | undefined)[] {
  return screen.queryAllByTestId("row").map((row) => row.dataset["sender"]);
}

/**
 * Finds one sender's row in the table.
 * @param sender - The row's address.
 * @returns Queries scoped to that row.
 */
export function row(sender: string) {
  const found = screen
    .getAllByTestId("row")
    .find((r) => r.dataset["sender"] === sender);
  if (!found) throw new Error(`no row for ${sender}`);
  return within(found);
}

/**
 * Reads one sender's Status column.
 * @param sender - The row's address.
 * @returns The visible text, empty for an active sender.
 */
export function statusOf(sender: string): string | null {
  return row(sender).getByTestId("status-cell").textContent;
}

/**
 * Ticks the checkboxes of these rows.
 * @param senders - The rows' addresses.
 */
export function select(...senders: string[]): void {
  for (const sender of senders)
    fireEvent.click(screen.getByLabelText(`Select ${sender}`));
}

/**
 * Types into the search box, replacing what it held.
 * @param text - The whole new search.
 */
export function search(text: string): void {
  fireEvent.change(screen.getByLabelText("Search senders"), {
    target: { value: text },
  });
}

/** Opens the confirm dialog for the current selection and submits it. */
export async function unsubscribeSelected(): Promise<void> {
  await click(screen.getByTestId("unsubscribe-button"));
  await click(screen.getByTestId("confirm-submit"));
}
