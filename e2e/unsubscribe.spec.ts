import { expect, test, type Page } from "@playwright/test";
import {
  DAILY_BRIEF,
  NORTHWIND,
  UNSUBSCRIBED,
  checkboxOf,
  methodCount,
  openDialog,
  rescan,
  rescanButton,
  resultRow,
  row,
  select,
  senders,
  statusOf,
  submit,
  summary,
  unsubscribeButton,
} from "./support/page";
import { openScannedPage } from "./support/server";

const MARK_DONE = "manual-done";
const TWO_UNSUBSCRIBED = "✅ 2 unsubscribed";

const showUnsubscribed = (page: Page) => page.getByTestId("show-unsubscribed");

test.beforeEach(openScannedPage);

test("unsubscribing one-click senders shows ✅ and the summary", async ({
  page,
}) => {
  // Demo senders whose one-click endpoint is /__fake/unsub/ok/... (answers 200).
  const ok = [DAILY_BRIEF, NORTHWIND, "offers@gadgetgrove.example"];
  await select(page, ...ok);
  const dialog = await openDialog(page);
  await expect(methodCount(dialog, "one-click")).toHaveText("3 by one-click");
  await expect(methodCount(dialog, "mailto")).toHaveCount(0);
  await expect(methodCount(dialog, "manual")).toHaveCount(0);

  // Hold the job polls, so the rows' in-flight state can be checked before any result arrives.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/jobs/*", async (route) => {
    await held;
    await route.continue();
  });
  await submit(dialog);
  await expect(dialog).toBeHidden();
  for (const sender of ok) {
    await expect(statusOf(page, sender)).toHaveText("Unsubscribing…");
    await expect(checkboxOf(page, sender)).toBeDisabled();
  }
  await expect(unsubscribeButton(page)).toBeDisabled();
  await expect(rescanButton(page)).toBeDisabled();
  release();

  for (const sender of ok)
    await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);
  const panel = page.getByTestId("results-panel");
  await expect(summary(page)).toHaveText("✅ 3 unsubscribed");
  expect((await senders(panel.getByTestId("result-row"))).sort()).toEqual(
    [...ok].sort(),
  );
  for (const sender of ok)
    await expect(resultRow(page, sender)).toContainText(UNSUBSCRIBED);

  // The selection is cleared once the job is done.
  await expect(unsubscribeButton(page)).toHaveText(
    "Unsubscribe from 0 selected",
  );
  await expect(
    page.locator('[data-testid="row-checkbox"]:checked'),
  ).toHaveCount(0);
  await expect(rescanButton(page)).toBeEnabled();

  await panel.getByTestId("results-dismiss").click();
  await expect(panel).toBeHidden();
  for (const sender of ok)
    await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);
});

test("failing one-click with mailto falls back and shows ✅", async ({
  page,
}) => {
  // Its one-click endpoint answers 500; the list also offers a mailto.
  const sender = "style@urbanthreads.example";
  await expect(row(page, sender).getByTestId("method-badge")).toHaveText(
    "One-click",
  );
  await select(page, sender);
  const dialog = await openDialog(page);
  await expect(methodCount(dialog, "one-click")).toHaveText("1 by one-click");
  await submit(dialog);

  await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);
  await expect(summary(page)).toHaveText("✅ 1 unsubscribed");
  await expect(resultRow(page, sender)).toContainText(UNSUBSCRIBED);
  await expect(resultRow(page, sender)).toContainText(
    "one-click: HTTP 500; sent email to unsubscribe@urbanthreads.example",
  );
});

test("manual sender shows Open and Mark done; Mark done turns it ✅", async ({
  page,
}) => {
  // Both have only an http link, so they end as manual.
  const wine = "cellar@sunsetwineclub.example";
  const arcade = "mail@retroarcade.example";
  await select(page, wine, arcade);
  const dialog = await openDialog(page);
  await expect(methodCount(dialog, "manual")).toHaveText(
    "2 manual: you'll finish in your browser",
  );
  await submit(dialog);

  await expect(summary(page)).toHaveText("↗ 2 needs you");
  const links = {
    [wine]:
      /^http:\/\/email\.sunsetwineclub\.example\/unsubscribe\?id=demo-\d+-\d+$/,
    [arcade]:
      /^http:\/\/email\.retroarcade\.example\/unsubscribe\?id=demo-\d+-\d+$/,
  };
  for (const [sender, href] of Object.entries(links)) {
    for (const place of [statusOf(page, sender), resultRow(page, sender)]) {
      await expect(place).toContainText("↗ Manual");
      const open = place.getByTestId("manual-open");
      await expect(open).toHaveText("Open");
      await expect(open).toHaveAttribute("href", href);
      await expect(open).toHaveAttribute("target", "_blank");
      await expect(open).toHaveAttribute("rel", "noopener noreferrer");
      await expect(place.getByTestId(MARK_DONE)).toHaveText("Mark done");
    }
  }

  // Mark done from the table row...
  await statusOf(page, wine).getByTestId(MARK_DONE).click();
  await expect(statusOf(page, wine)).toHaveText(UNSUBSCRIBED);
  await expect(resultRow(page, wine)).toContainText(UNSUBSCRIBED);
  await expect(resultRow(page, wine).getByTestId(MARK_DONE)).toHaveCount(0);
  await expect(summary(page)).toHaveText("✅ 1 unsubscribed · ↗ 1 needs you");

  // ...and from the results panel.
  await resultRow(page, arcade).getByTestId(MARK_DONE).click();
  await expect(statusOf(page, arcade)).toHaveText(UNSUBSCRIBED);
  await expect(summary(page)).toHaveText(TWO_UNSUBSCRIBED);

  // The server recorded both: after a reload they load as unsubscribed, so they are hidden by default.
  await page.reload();
  await expect(page.getByTestId("row").first()).toBeVisible();
  await expect(row(page, wine)).toHaveCount(0);
  await expect(row(page, arcade)).toHaveCount(0);
  await showUnsubscribed(page).check();
  await expect(statusOf(page, wine)).toHaveText(UNSUBSCRIBED);
  await expect(statusOf(page, arcade)).toHaveText(UNSUBSCRIBED);
});

test("trash cleanup then Rescan removes those senders from the table", async ({
  page,
}) => {
  const picked = ["hello@pixelpine.example", "team@harborfitness.example"];
  const rows = page.getByTestId("row");
  const total = await rows.count();
  await select(page, ...picked);
  const dialog = await openDialog(page);
  await dialog.getByTestId("cleanup-trash").check();
  await submit(dialog);

  await expect(summary(page)).toHaveText(TWO_UNSUBSCRIBED);
  for (const sender of picked)
    await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);

  await rescan(page);
  for (const sender of picked) await expect(row(page, sender)).toHaveCount(0);
  await expect(rows).toHaveCount(total - picked.length);
  await expect(page.getByTestId("results-panel")).toBeHidden();

  // Their mail is in Trash, which the scan excludes, so Show unsubscribed doesn't bring them back.
  await showUnsubscribed(page).check();
  await expect(rows).toHaveCount(total - picked.length);
  for (const sender of picked) await expect(row(page, sender)).toHaveCount(0);
});

test("leave cleanup then Rescan hides unsubscribed senders until Show unsubscribed is toggled", async ({
  page,
}) => {
  const picked = [
    "newsletter@brightsidebooks.example",
    "news@summitair.example",
  ];
  const rows = page.getByTestId("row");
  const total = await rows.count();
  await select(page, ...picked);
  const dialog = await openDialog(page);
  await submit(dialog); // Default: Leave

  await expect(summary(page)).toHaveText(TWO_UNSUBSCRIBED);
  // Unsubscribed during this session: they stay visible until the next scan (§3.3).
  for (const sender of picked)
    await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);
  await expect(rows).toHaveCount(total);

  await rescan(page);
  for (const sender of picked) await expect(row(page, sender)).toHaveCount(0);
  await expect(rows).toHaveCount(total - picked.length);

  await showUnsubscribed(page).check();
  await expect(rows).toHaveCount(total);
  for (const sender of picked)
    await expect(statusOf(page, sender)).toHaveText(UNSUBSCRIBED);
});
