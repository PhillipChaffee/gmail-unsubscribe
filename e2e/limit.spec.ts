import { expect, test } from "@playwright/test";
import type { Job } from "../shared/types";
import { rescanButton } from "./support/page";
import { openScannedPage } from "./support/server";

test.beforeEach(openScannedPage);

test("a scan that waits for Gmail's limit says so", async ({ page }) => {
  let waiting = true;
  await page.route("**/api/jobs/*", async (route) => {
    const job = (await (await route.fetch()).json()) as Job;
    const held: Job = { ...job, state: "running", waitMs: 31_000 };
    await route.fulfill({ json: waiting ? held : job });
  });
  await rescanButton(page).click();
  const notice = page.getByTestId("gmail-wait-notice");
  await expect(notice).toHaveText(
    "Waiting for Gmail's per-minute limit. Continues in about 31 s.",
  );
  waiting = false;
  await expect(notice).toHaveCount(0);
});
