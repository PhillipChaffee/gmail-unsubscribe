// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SignIn } from "../../../web/components/SignIn";

afterEach(cleanup);

describe("SignIn", () => {
  it("links to the Google sign-in", () => {
    render(<SignIn expired={false} />);
    const link = screen.getByRole("link", { name: "Connect Gmail" });
    expect(link.getAttribute("href")).toBe("/api/auth/login");
    expect(screen.queryByTestId("expired-message")).toBeNull();
  });

  it("explains why an expired sign-in must be renewed", () => {
    render(<SignIn expired />);
    expect(screen.getByTestId("expired-message").textContent).toContain(
      "must reconnect every 7 days",
    );
  });
});
