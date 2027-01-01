import { expect, test } from "@playwright/test";
import type { Job, JobStartResponse } from "../shared/types";
import {
  DAILY_BRIEF,
  UNSUBSCRIBED,
  openDialog,
  rescan,
  rescanButton,
  select,
  senders,
  statusOf,
  submit,
  summary,
} from "./support/page";
import { openScannedPage, resetServer } from "./support/server";

test.beforeEach(openScannedPage);

test("a 409 at start follows the running job and clears its notice once that job ends", async ({
  page,
  request,
}) => {
  const mine = DAILY_BRIEF;
  const other = "offers@gadgetgrove.example";
  // Another tab's job, started through the API.
  const started = await request.post("/api/unsubscribe", {
    data: { senders: [other], cleanup: "leave" },
  });
  expect(started.status()).toBe(202);
  const { jobId } = (await started.json()) as JobStartResponse;

  // A demo job ends within milliseconds, too soon to race from the page. So the page sees the job as the server
  // shows it while it runs: the page's start gets the busy answer (§5: 409 { activeJobId }), and its first poll
  // finds the job still running. Later polls are held until release.
  await page.route("**/api/unsubscribe", (route) =>
    route.fulfill({ status: 409, json: { activeJobId: jobId } }),
  );
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let polls = 0;
  await page.route("**/api/jobs/*", async (route) => {
    if (polls++ === 0) {
      const job = (await (await route.fetch()).json()) as Job;
      await route.fulfill({ json: { ...job, state: "running", results: [] } });
      return;
    }
    await held;
    await route.continue();
  });

  await select(page, mine);
  await submit(await openDialog(page));

  // The page follows the running job, and nothing of its own started.
  await expect(statusOf(page, other)).toHaveText("Unsubscribing…");
  await expect(rescanButton(page)).toBeDisabled();
  await expect(statusOf(page, mine)).toHaveText("");
  // The notice stays while that job runs...
  const notice = page.getByRole("alert");
  await expect(notice).toHaveText(
    "Another job is already running. Try again when it finishes.",
  );

  // ...and goes once it ends; the panel shows the followed job's results.
  release();
  await expect(statusOf(page, other)).toHaveText(UNSUBSCRIBED);
  await expect(summary(page)).toHaveText("✅ 1 unsubscribed");
  expect(await senders(page.getByTestId("result-row"))).toEqual([other]);
  await expect(notice).toHaveCount(0);
  await expect(statusOf(page, mine)).toHaveText("");
});

test("acting on a scan the server no longer holds shows the restart notice, not a raw error", async ({
  page,
  request,
}) => {
  const sender = DAILY_BRIEF;
  // What a server restart does to the page's scan (§10): the server forgets it while the table stays.
  await resetServer(request);
  await select(page, sender);
  await submit(await openDialog(page));

  await expect(page.getByTestId("restart-notice")).toHaveText(
    "The server restarted, rescan to continue.",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText("NO_SCAN")).toHaveCount(0);

  // Rescanning clears the notice and the table works again.
  await rescan(page);
  await expect(page.getByTestId("restart-notice")).toHaveCount(0);
});
