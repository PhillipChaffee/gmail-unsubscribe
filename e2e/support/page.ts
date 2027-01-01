import { expect, type Locator, type Page } from "@playwright/test";
import type { Method } from "../../shared/types";

/** The demo mailbox's busiest sender: one-click, and its endpoint answers 200. */
export const DAILY_BRIEF = "briefing@dailybrief.example";
/** Another one-click sender whose endpoint answers 200. */
export const NORTHWIND = "deals@northwindoutfitters.example";
export const UNSUBSCRIBED = "✅ Unsubscribed";

/**
 * Reads the senders of rows in a table or in the results panel.
 * @param rows - Elements that carry `data-sender`.
 * @returns Their addresses, from top to bottom.
 */
export const senders = (rows: Locator): Promise<string[]> =>
  rows.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-sender") ?? ""),
  );

/**
 * Finds one sender's row in the table.
 * @param page - The signed-in page.
 * @param sender - The row's address.
 * @returns The row, which the search or Show unsubscribed may hide.
 */
export const row = (page: Page, sender: string): Locator =>
  page.locator(`[data-testid="row"][data-sender="${sender}"]`);

/**
 * Finds one sender's checkbox in the table.
 * @param page - The signed-in page.
 * @param sender - The row's address.
 * @returns The checkbox that selects the row.
 */
export const checkboxOf = (page: Page, sender: string): Locator =>
  row(page, sender).getByTestId("row-checkbox");

/**
 * Finds one sender's Status column.
 * @param page - The signed-in page.
 * @param sender - The row's address.
 * @returns The cell, empty for an active sender.
 */
export const statusOf = (page: Page, sender: string): Locator =>
  row(page, sender).getByTestId("status-cell");

/**
 * Finds one sender's line in the results panel.
 * @param page - The page after an unsubscribe job finished.
 * @param sender - The line's address.
 * @returns The line with the outcome and its actions.
 */
export const resultRow = (page: Page, sender: string): Locator =>
  page.locator(`[data-testid="result-row"][data-sender="${sender}"]`);

/**
 * Finds the headline of the results panel.
 * @param page - The page after an unsubscribe job finished.
 * @returns The count of each outcome.
 */
export const summary = (page: Page): Locator =>
  page.getByTestId("results-summary");

/**
 * Finds the button that opens the confirm dialog.
 * @param page - The signed-in page.
 * @returns The button, whose text counts the selected rows.
 */
export const unsubscribeButton = (page: Page): Locator =>
  page.getByTestId("unsubscribe-button");

/**
 * Finds the button that starts a new scan.
 * @param page - The signed-in page.
 * @returns The button, disabled while a job runs.
 */
export const rescanButton = (page: Page): Locator =>
  page.getByTestId("rescan-button");

/**
 * Ticks the checkboxes of these rows.
 * @param page - The signed-in page, with the rows shown.
 * @param list - The rows' addresses.
 */
export async function select(page: Page, ...list: string[]): Promise<void> {
  for (const sender of list) await checkboxOf(page, sender).check();
}

/**
 * Opens the confirm dialog for the current selection.
 * @param page - The signed-in page, with at least one row selected.
 * @returns The visible dialog.
 */
export async function openDialog(page: Page): Promise<Locator> {
  await unsubscribeButton(page).click();
  const dialog = page.getByTestId("confirm-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Finds one method's line in the confirm dialog.
 * @param dialog - The open confirm dialog.
 * @param method - How its senders are unsubscribed.
 * @returns The line with the count, absent when no sender uses the method.
 */
export const methodCount = (dialog: Locator, method: Method): Locator =>
  dialog.getByTestId(`confirm-count-${method}`);

/**
 * Confirms the unsubscribe.
 * @param dialog - The open confirm dialog.
 */
export async function submit(dialog: Locator): Promise<void> {
  await dialog.getByTestId("confirm-submit").click();
}

/**
 * Clicks Rescan and waits until the new scan is loaded.
 * @param page - The signed-in page, with no job running.
 */
export async function rescan(page: Page): Promise<void> {
  const loaded = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/scan/latest" && res.ok(),
  );
  await rescanButton(page).click();
  await loaded;
}
