import { Response } from "undici";
import { describe, expect, it } from "vitest";
import { refusalReason } from "../../server/unsub/refusalReason";

const JSON_TYPE = "application/json";
const TEXT_TYPE = "text/plain";

const reasonFor = (type: string, body: string) =>
  refusalReason(
    new Response(body, { status: 428, headers: { "Content-Type": type } }),
  );

describe("refusalReason", () => {
  it("passes on plain text as one line, without control characters", async () => {
    expect(
      await reasonFor(
        "text/plain; charset=utf-8",
        "Check your email\r\n to confirm\x07",
      ),
    ).toBe("Check your email to confirm");
  });

  it.each(["message", "error", "detail"])(
    "passes on the %s of a JSON body",
    async (field) => {
      const body = JSON.stringify({ [field]: "Check your email" });
      expect(await reasonFor(JSON_TYPE, body)).toBe("Check your email");
    },
  );

  it("cuts a long text short", async () => {
    expect(await reasonFor(TEXT_TYPE, "x".repeat(50_000))).toBe(
      `${"x".repeat(200)}…`,
    );
  });

  it.each([
    ["an HTML page", "text/html", "<h1>No</h1>"],
    ["broken JSON", JSON_TYPE, "{broken"],
    ["JSON without a text", JSON_TYPE, "null"],
    ["the status's own name", TEXT_TYPE, "Precondition Required"],
  ])("leaves out %s", async (_what, type, body) => {
    expect(await reasonFor(type, body)).toBe("");
  });

  it("copes with an answer that has no body or can't be read", async () => {
    expect(await refusalReason(new Response(null, { status: 500 }))).toBe("");
    const locked = new Response("busy", {
      status: 500,
      headers: { "Content-Type": TEXT_TYPE },
    });
    locked.body?.getReader();
    expect(await refusalReason(locked)).toBe("");
  });

  it("says that a redirect confirms nothing, even when its body can't be discarded", async () => {
    const res = new Response("moved", { status: 302 });
    res.body?.getReader();
    expect(await refusalReason(res)).toBe("redirect, not confirmed");
  });
});
