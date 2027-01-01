// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CleanupMode, Subscription } from "../../../shared/types";
import { ConfirmDialog } from "../../../web/components/ConfirmDialog";
import { stubDialogMethods } from "../support/dialog";
import { subscription } from "../support/fixtures";

const onCancel = vi.fn<() => void>();
const onConfirm = vi.fn<(cleanup: CleanupMode) => void>();

const open = (subs: Subscription[]) =>
  render(
    <ConfirmDialog subs={subs} onCancel={onCancel} onConfirm={onConfirm} />,
  );
const dialog = () => screen.getByTestId<HTMLDialogElement>("confirm-dialog");
const isChecked = (label: string) =>
  screen.getByLabelText<HTMLInputElement>(label).checked;

beforeEach(stubDialogMethods);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ConfirmDialog", () => {
  it("counts the senders per method, without the methods nobody uses", () => {
    open([
      subscription("a@x.com"),
      subscription("b@x.com"),
      subscription("c@x.com", { method: "manual" }),
    ]);
    expect(screen.getByRole("heading").textContent).toBe(
      "Unsubscribe from 3 senders?",
    );
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["2 by one-click", "1 manual: you'll finish in your browser"]);
  });

  it("says that an email method sends from the user's account", () => {
    open([subscription("a@x.com", { method: "mailto" })]);
    expect(screen.getByRole("heading").textContent).toBe(
      "Unsubscribe from 1 sender?",
    );
    expect(screen.getByRole("listitem").textContent).toBe(
      "1 by email: sends an unsubscribe email from your account",
    );
  });

  it("confirms with Leave unless another cleanup is chosen", () => {
    open([subscription("a@x.com")]);
    const submit = screen.getByRole("button", { name: "Unsubscribe" });
    expect(isChecked("Leave them")).toBe(true);
    fireEvent.click(submit);
    fireEvent.click(screen.getByLabelText("Move to Trash"));
    expect(isChecked("Leave them")).toBe(false);
    fireEvent.click(submit);
    expect(onConfirm.mock.calls).toEqual([["leave"], ["trash"]]);
  });

  it("cancels on the button and on Escape, leaving the closing to its parent", () => {
    open([subscription("a@x.com")]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    const escape = new Event("cancel", { cancelable: true });
    fireEvent(dialog(), escape);
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(escape.defaultPrevented).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("is modal while mounted and closes before it is removed", () => {
    const { unmount } = open([subscription("a@x.com")]);
    const element = dialog();
    expect(element.open).toBe(true);
    unmount();
    expect(element.open).toBe(false);
  });
});

describe("ConfirmDialog: addresses that several senders use", () => {
  const plain = subscription("a@x.com");
  const shared = ["b@x.com", "c@x.com"].map((sender) =>
    subscription(sender, { otherNames: ["Ben"] }),
  );
  const warning = () => screen.queryByTestId("confirm-shared")?.textContent;

  it("says nothing when there are none", () => {
    open([plain]);
    expect(warning()).toBeUndefined();
  });

  it("warns that only some of the mail may stop", () => {
    open([plain, ...shared.slice(0, 1)]);
    expect(warning()).toBe(
      "1 address is used by several senders. The unsubscribe link comes from the newest email, so it may stop only some of that mail.",
    );
  });

  it("counts them", () => {
    open(shared);
    expect(warning()).toMatch(/^2 addresses are used by several senders\./);
  });
});
