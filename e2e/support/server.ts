import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { ScanResult } from "../../shared/types";

/**
 * Puts the demo mailbox back to its first state; the server also forgets its scan.
 * @param request - The test's API client.
 */
export async function resetServer(request: APIRequestContext): Promise<void> {
  expect((await request.post("/__fake/reset")).ok()).toBe(true);
}

/**
 * Opens the page on a fresh demo mailbox and waits for its first scan.
 * @param fixtures - The test's page and API client.
 * @param fixtures.page - Shows the rows afterwards.
 * @param fixtures.request - Resets the server first.
 */
export async function openScannedPage({
  page,
  request,
}: {
  page: Page;
  request: APIRequestContext;
}): Promise<void> {
  await resetServer(request);
  await page.goto("/");
  await expect(page.getByTestId("row").first()).toBeVisible();
}

/**
 * Reads the server's view of a sender's row in its latest scan.
 * @param request - The test's API client.
 * @param sender - The row's address.
 * @returns Its status, or undefined when the scan has no such sender.
 */
export async function serverStatus(
  request: APIRequestContext,
  sender: string,
): Promise<string | undefined> {
  const scan = (await (
    await request.get("/api/scan/latest")
  ).json()) as ScanResult;
  return scan.subscriptions.find((s) => s.sender === sender)?.status;
}
