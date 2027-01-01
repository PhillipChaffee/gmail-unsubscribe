import { expect, test, type Page } from "@playwright/test";
import { DAILY_BRIEF, openDialog, row, senders } from "./support/page";
import { resetServer } from "./support/server";

const searchInput = (page: Page) => page.getByTestId("search-input");

test.beforeEach(async ({ page, request }) => {
  await resetServer(request);
  await page.goto("/");
});

test("shows demo banner and account email", async ({ page }) => {
  await expect(page.getByTestId("demo-banner")).toHaveText(
    "Demo mode: fake mailbox",
  );
  await expect(page.getByTestId("account-email")).toHaveText(
    "demo@example.com",
  );
});

test("auto-scans and lists rows sorted by count desc", async ({ page }) => {
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(1);

  // The 40-message sender is first, and no row has a higher count than the one above it.
  await expect(rows.first()).toHaveAttribute("data-sender", DAILY_BRIEF);
  const counts = (await rows.locator("td.col-count").allTextContents()).map(
    Number,
  );
  expect(counts[0]).toBe(40);
  expect(counts[0]).toBeGreaterThanOrEqual(counts[1] ?? NaN);
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
});

test("search filters rows by subject text", async ({ page }) => {
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();

  // "Morning Brief: markets edge higher" is The Daily Brief's latest subject; the case differs on purpose.
  await searchInput(page).fill("morning brief");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-sender", DAILY_BRIEF);

  await searchInput(page).fill("");
  await expect(rows).toHaveCount(total);
});

test("select-all selects only filtered rows", async ({ page }) => {
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();

  // Two "deals@" addresses and one "This week's fresh deals" subject.
  await searchInput(page).fill("deals");
  await expect(rows).toHaveCount(3);
  const filtered = await senders(rows);
  await page.getByTestId("select-all").check();

  await searchInput(page).fill("");
  await expect(rows).toHaveCount(total);
  const checked = page.locator(
    '[data-testid="row"]:has([data-testid="row-checkbox"]:checked)',
  );
  await expect(checked).toHaveCount(filtered.length);
  expect((await senders(checked)).sort()).toEqual([...filtered].sort());
});

test("clicking sort-sender sorts alphabetically", async ({ page }) => {
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  const names = rows.locator(".sender-name");
  const byCount = await names.allTextContents();
  const collator = new Intl.Collator("en", {
    sensitivity: "base",
    numeric: true,
  });
  const alphabetical = [...byCount].sort((a, b) => collator.compare(a, b));
  expect(alphabetical).not.toEqual(byCount);

  await page.getByTestId("sort-sender").click();
  await expect(names).toHaveText(alphabetical);
  await page.getByTestId("sort-sender").click();
  await expect(names).toHaveText([...alphabetical].reverse());
});

test("method badges show One-click, Email and Manual", async ({ page }) => {
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  const badge = (sender: string) =>
    row(page, sender).getByTestId("method-badge");

  expect(
    new Set(await page.getByTestId("method-badge").allTextContents()),
  ).toEqual(new Set(["One-click", "Email", "Manual"]));
  await expect(badge(DAILY_BRIEF)).toHaveText("One-click");
  await expect(badge("hello@maplestreetbakery.example")).toHaveText("Email"); // Mailto only
  await expect(badge("hello@freshmealkits.example")).toHaveText("Email"); // One-click headers, DKIM gate fails
  await expect(badge("cellar@sunsetwineclub.example")).toHaveText("Manual"); // HTTP link only
});

test("search ignores spaces around the text", async ({ page }) => {
  await searchInput(page).fill(" morning brief ");
  await expect(page.getByTestId("row")).toHaveCount(1);
});

test("a shared address shows everyone who uses it, and is found by any of their names", async ({
  page,
}) => {
  await searchInput(page).fill("rosa marsh");
  const shared = page.getByTestId("row");
  await expect(shared).toHaveCount(1);
  await expect(shared.locator(".sender-name")).toHaveText(
    "news@gardencollective.example",
  );
  await expect(shared.locator(".sender-address")).toHaveText(
    "Used by Community Garden Collective, Rosa Marsh",
  );

  await shared.getByTestId("row-checkbox").check();
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("confirm-shared")).toContainText(
    "1 address is used by several senders",
  );
});
