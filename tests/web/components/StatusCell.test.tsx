// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Subscription } from "../../../shared/types";
import { StatusCell } from "../../../web/components/StatusCell";
import { subscription } from "../support/fixtures";

const SENDER = "a@x.com";
const onManualDone = vi.fn<(sender: string) => void>();

/**
 * Renders the cell for one sender.
 * @param overrides - The status, and what belongs to it.
 * @param pending - Whether a job is working on the sender.
 * @returns What the cell says.
 */
const textFor = (overrides: Partial<Subscription>, pending = false) => {
  render(
    <StatusCell
      sub={subscription(SENDER, overrides)}
      pending={pending}
      onManualDone={onManualDone}
    />,
  );
  return screen.getByTestId("status-cell").textContent;
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("StatusCell", () => {
  it.each([
    ["active", ""],
    ["unsubscribed", "✅ Unsubscribed"],
    ["still-sending", "⚠ Still sending"],
    ["failed", "❌ Failed"],
  ] as const)("shows %s as %j", (status, text) => {
    expect(textFor({ status })).toBe(text);
  });

  it("shows a running unsubscribe over the status before it", () => {
    expect(textFor({ status: "failed" }, true)).toBe("Unsubscribing…");
  });

  it("gives the reason of a failure, also as the title of a cut-off text", () => {
    const text = "❌ Failed: HTTP 500";
    const lastAttempt = {
      outcome: "failed",
      at: 0,
      detail: "HTTP 500",
    } as const;
    expect(textFor({ status: "failed", lastAttempt })).toBe(text);
    expect(screen.getByTitle(text)).toBeDefined();
  });

  it("says why a sender is manual, next to its actions", () => {
    const detail = "one-click: HTTP 405";
    const lastAttempt = { outcome: "manual-pending", at: 0, detail } as const;
    textFor({ status: "manual", lastAttempt });
    expect(screen.getByText(detail).title).toBe(detail);
    expect(screen.getByRole("button", { name: "Mark done" })).toBeDefined();
  });

  it("opens the attempt's link, or else the list's own, in a new tab", () => {
    const targets = { webUrl: "https://x.com/list" };
    textFor({ status: "manual", targets });
    const open = screen.getByRole("link", { name: "Open" });
    expect(open.getAttribute("href")).toBe("https://x.com/list");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
    cleanup();

    const lastAttempt = {
      outcome: "manual-pending",
      at: 0,
      detail: "",
      manualUrl: "https://x.com/attempt",
    } as const;
    textFor({ status: "manual", targets, lastAttempt });
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://x.com/attempt",
    );
  });

  it("offers Mark done, without Open, when a manual sender has no link", () => {
    textFor({ status: "manual" });
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(onManualDone).toHaveBeenCalledExactlyOnceWith(SENDER);
  });
});
