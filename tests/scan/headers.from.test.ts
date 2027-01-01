import { describe, expect, it } from "vitest";
import { decodeRfc2047, parseFrom } from "../../server/scan/headers";

describe("decodeRfc2047", () => {
  it("decodes B words", () => {
    expect(decodeRfc2047("=?UTF-8?B?QWNtZSDinKg=?=")).toBe("Acme ✨");
  });

  it("decodes Q words", () => {
    expect(decodeRfc2047("=?utf-8?Q?Caf=C3=A9_News?=")).toBe("Café News");
  });

  it("joins adjacent encoded words without the space", () => {
    expect(decodeRfc2047("=?UTF-8?Q?Caf?= =?UTF-8?Q?=C3=A9?=")).toBe("Café");
  });

  it("keeps whitespace between an encoded word and plain text", () => {
    expect(decodeRfc2047("=?UTF-8?Q?Caf=C3=A9?= News")).toBe("Café News");
  });

  it("reads an unknown charset as UTF-8", () => {
    expect(decodeRfc2047("=?x-unknown?Q?Caf=C3=A9?=")).toBe("Café");
  });
  it("returns plain text unchanged", () => {
    expect(decodeRfc2047("Hello World")).toBe("Hello World");
  });
});

describe("parseFrom", () => {
  it("parses name and address, lowercasing the address", () => {
    expect(parseFrom("Acme Deals <Deals@Acme.com>")).toEqual({
      name: "Acme Deals",
      address: "deals@acme.com",
    });
  });

  it("handles quoted names with commas", () => {
    expect(parseFrom('"Doe, Jane" <jane@x.io>')).toEqual({
      name: "Doe, Jane",
      address: "jane@x.io",
    });
  });

  it("handles a bare address", () => {
    expect(parseFrom("news@x.io")).toEqual({ name: "", address: "news@x.io" });
  });

  it("decodes encoded names", () => {
    expect(parseFrom("=?UTF-8?B?QWNtZSDinKg=?= <a@b.co>")).toEqual({
      name: "Acme ✨",
      address: "a@b.co",
    });
  });

  it("returns null for undefined or garbage", () => {
    expect(parseFrom(undefined)).toBeNull();
    expect(parseFrom("not an address")).toBeNull();
  });
});
