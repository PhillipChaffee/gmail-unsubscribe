import { describe, expect, it } from "vitest";
import { statusFromResult } from "../../shared/status";
import type { SenderResult } from "../../shared/types";

describe("statusFromResult", () => {
  it("maps each outcome to the row status", () => {
    const r = (outcome: SenderResult["outcome"]): SenderResult => ({
      sender: "news@shop.com",
      outcome,
      detail: "",
    });
    expect(statusFromResult(r("unsubscribed"))).toBe("unsubscribed");
    expect(statusFromResult(r("manual"))).toBe("manual");
    expect(statusFromResult(r("failed"))).toBe("failed");
  });
});
