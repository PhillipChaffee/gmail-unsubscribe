// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ScanProgress } from "../../../web/components/ScanProgress";

const bar = () => screen.getByRole("progressbar", { hidden: true });

afterEach(cleanup);

describe("ScanProgress", () => {
  it("counts the emails read so far", () => {
    render(<ScanProgress progress={{ done: 1234, total: 5678 }} />);
    expect(screen.getByRole("status").textContent).toBe(
      "Scanning… 1,234 / 5,678 emails",
    );
    expect(bar().getAttribute("value")).toBe("1234");
    expect(bar().getAttribute("max")).toBe("5678");
  });

  it("shows no count while the total is unknown", () => {
    render(<ScanProgress progress={{ done: 0, total: 0 }} />);
    expect(screen.getByRole("status").textContent).toBe("Scanning…");
    expect(bar().hasAttribute("value")).toBe(false);
  });
});
