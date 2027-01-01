import { expect, test, type Locator } from "@playwright/test";
import type { StatusResponse } from "../shared/types";
import { openScannedPage } from "./support/server";

test.beforeEach(openScannedPage);

/**
 * Finds elements whose content is wider than their box.
 * @param elements - Cells or headings of the table.
 * @returns The text of each one that is cut off or spills over.
 */
const clipped = (elements: Locator): Promise<string[]> =>
  elements.evaluateAll((els) =>
    els
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent),
  );

test("the table is readable at 1024px", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await clipped(page.locator("th"))).toEqual([]);
  expect(await clipped(page.locator("td.col-method"))).toEqual([]);
  const subject = await page.locator("td .subject").first().boundingBox();
  expect(subject?.width).toBeGreaterThan(140); // About 20 letters
});

test("nothing runs off a 375px screen, even with a long account address", async ({
  page,
}) => {
  const email = "a.rather.long.account.name@mail.example.com";
  await page.route("**/api/status", async (route) => {
    const status = (await (await route.fetch()).json()) as StatusResponse;
    await route.fulfill({ json: { ...status, email } });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await expect(page.getByTestId("account-email")).toHaveText(email);
  for (const id of [
    "signout-button",
    "rescan-button",
    "unsubscribe-button",
    "search-input",
  ]) {
    const box = await page.getByTestId(id).boundingBox();
    expect((box?.x ?? NaN) + (box?.width ?? NaN), id).toBeLessThanOrEqual(375);
  }
});
