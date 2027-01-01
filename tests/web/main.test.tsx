// @vitest-environment jsdom
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "./support/fakeServer";
import { SIGNED_IN } from "./support/fixtures";

/**
 * Loads the entry point afresh, as opening the page does.
 * @returns Settles once the first render is done, or rejects if the entry point throws.
 */
const openPage = () => act(() => import("../../web/main"));

beforeEach(() => {
  vi.resetModules();
  const server = new FakeServer();
  server.status = { ...SIGNED_IN, signedIn: false };
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("the page's entry point", () => {
  it("renders the app into #root", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await openPage();
    expect(
      await screen.findByRole("link", { name: "Connect Gmail" }),
    ).toBeDefined();
  });

  it("fails loudly when the page has no #root", async () => {
    await expect(openPage()).rejects.toThrow("Missing #root element");
  });
});
