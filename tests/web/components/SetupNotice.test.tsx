// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SetupNotice } from "../../../web/components/SetupNotice";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ["3000", "http://127.0.0.1:3000/api/auth/callback"],
  ["", "http://127.0.0.1/api/auth/callback"],
])("gives the redirect URI for port %j", (port, redirectUri) => {
  vi.stubGlobal("location", { port });
  render(<SetupNotice />);
  expect(screen.getByText(redirectUri)).toBeDefined();
});
