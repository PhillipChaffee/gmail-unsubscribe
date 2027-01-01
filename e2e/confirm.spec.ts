import { expect, test } from "@playwright/test";
import type { StatusResponse } from "../shared/types";
import {
  DAILY_BRIEF,
  NORTHWIND,
  UNSUBSCRIBED,
  checkboxOf,
  methodCount,
  openDialog,
  select,
  senders,
  statusOf,
  submit,
  summary,
  unsubscribeButton,
} from "./support/page";
import { openScannedPage, serverStatus } from "./support/server";

const TWO_SELECTED = "Unsubscribe from 2 selected";

test.beforeEach(openScannedPage);

test("confirm dialog shows per-method counts and defaults to Leave", async ({
  page,
}) => {
  await select(
    page,
    DAILY_BRIEF, // One-click
    NORTHWIND, // One-click
    "team@harborfitness.example", // One-click
    "hello@maplestreetbakery.example", // Email (mailto only)
    "hello@freshmealkits.example", // Email (one-click headers, DKIM gate fails)
    "cellar@sunsetwineclub.example", // Manual (http link only)
  );
  await expect(unsubscribeButton(page)).toHaveText(
    "Unsubscribe from 6 selected",
  );
  const dialog = await openDialog(page);

  await expect(dialog.getByRole("heading")).toHaveText(
    "Unsubscribe from 6 senders?",
  );
  await expect(methodCount(dialog, "one-click")).toHaveText("3 by one-click");
  await expect(methodCount(dialog, "mailto")).toHaveText(
    "2 by email: sends an unsubscribe email from your account",
  );
  await expect(methodCount(dialog, "manual")).toHaveText(
    "1 manual: you'll finish in your browser",
  );
  await expect(dialog).toContainText("Existing emails from these senders:");

  await expect(dialog.getByTestId("cleanup-leave")).toBeChecked();
  await expect(dialog.getByTestId("cleanup-archive")).not.toBeChecked();
  await expect(dialog.getByTestId("cleanup-trash")).not.toBeChecked();
  await expect(dialog.getByLabel("Leave them")).toBeChecked();
  await expect(dialog.getByLabel("Archive")).not.toBeChecked();
  await expect(dialog.getByLabel("Move to Trash")).not.toBeChecked();
  await expect(dialog.getByTestId("confirm-cancel")).toHaveText("Cancel");
  await expect(dialog.getByTestId("confirm-submit")).toHaveText("Unsubscribe");
});

test("cancel closes dialog without changes", async ({ page, request }) => {
  const picked = [DAILY_BRIEF, "hello@maplestreetbakery.example"];
  await select(page, ...picked);

  let dialog = await openDialog(page);
  await dialog.getByTestId("cleanup-trash").check();
  await dialog.getByTestId("confirm-cancel").click();
  await expect(dialog).toBeHidden();

  // Nothing ran: no job, the rows are unchanged and still selected.
  await expect(unsubscribeButton(page)).toHaveText(TWO_SELECTED);
  for (const sender of picked) {
    await expect(statusOf(page, sender)).toHaveText("");
    await expect(checkboxOf(page, sender)).toBeChecked();
    expect(await serverStatus(request, sender)).toBe("active");
  }
  expect(
    ((await (await request.get("/api/status")).json()) as StatusResponse)
      .activeJobId,
  ).toBeUndefined();

  // Reopening starts from Leave again, and Escape cancels too.
  dialog = await openDialog(page);
  await expect(dialog.getByTestId("cleanup-leave")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(unsubscribeButton(page)).toHaveText(TWO_SELECTED);
});

test("selected rows hidden by search are not unsubscribed", async ({
  page,
  request,
}) => {
  const shown = DAILY_BRIEF;
  const hidden = NORTHWIND;
  await select(page, shown, hidden);
  await expect(unsubscribeButton(page)).toHaveText(TWO_SELECTED);

  await page.getByTestId("search-input").fill("dailybrief");
  await expect(page.getByTestId("row")).toHaveCount(1);
  await expect(unsubscribeButton(page)).toHaveText(
    "Unsubscribe from 1 selected",
  );

  const dialog = await openDialog(page);
  await expect(dialog.getByRole("heading")).toHaveText(
    "Unsubscribe from 1 sender?",
  );
  await expect(methodCount(dialog, "one-click")).toHaveText("1 by one-click");
  await submit(dialog);

  await expect(summary(page)).toHaveText("✅ 1 unsubscribed");
  expect(await senders(page.getByTestId("result-row"))).toEqual([shown]);

  await page.getByTestId("search-input").fill("");
  await expect(statusOf(page, shown)).toHaveText(UNSUBSCRIBED);
  await expect(statusOf(page, hidden)).toHaveText("");
  expect(await serverStatus(request, hidden)).toBe("active");
});
