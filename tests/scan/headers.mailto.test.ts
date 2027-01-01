import { describe, expect, it } from "vitest";
import { parseMailto } from "../../server/scan/headers";

describe("parseMailto", () => {
  it("parses address, subject and body, keeping + literal", () => {
    expect(parseMailto("mailto:u@x.com?subject=Unsub%20me&body=a+b")).toEqual({
      to: "u@x.com",
      subject: "Unsub me",
      body: "a+b",
    });
  });

  it("defaults subject/body to unsubscribe", () => {
    expect(parseMailto("mailto:u@x.com")).toEqual({
      to: "u@x.com",
      subject: "unsubscribe",
      body: "unsubscribe",
    });
    expect(parseMailto("mailto:u@x.com?subject=&body=")).toEqual({
      to: "u@x.com",
      subject: "unsubscribe",
      body: "unsubscribe",
    });
  });

  it("rejects anything but exactly one plain address, so a header can't add recipients", () => {
    for (const m of [
      "mailto:unsub@list.com,boss@victim-corp.com?subject=I%20resign",
      "mailto:unsub@list.com%2Cboss@victim-corp.com",
      "mailto:unsub@list.com;boss@victim-corp.com",
      "mailto:a@x.com,b",
      "mailto:List%20%3Cunsub@list.com%3E",
      "mailto:unsub@list.com%20boss@victim-corp.com",
      "mailto:@list.com",
      "mailto:unsub@",
    ]) {
      expect(parseMailto(m), m).toBeNull();
    }
  });

  it("rejects any control character, not only CR/LF", () => {
    expect(parseMailto("mailto:u@x.com%00")).toBeNull();
    expect(parseMailto("mailto:u@x.com?subject=a%00b")).toBeNull();
    expect(parseMailto("mailto:u@x.com?subject=a%09b")).toBeNull();
    expect(parseMailto("mailto:u@x.com?body=a%7Fb")).toBeNull();
    expect(parseMailto("mailto:u@x.com?body=a%1Bb")).toBeNull();
  });

  it("rejects CR/LF injection", () => {
    expect(
      parseMailto("mailto:u@x.com?subject=hi%0D%0ABcc:%20evil@x.com"),
    ).toBeNull();
    expect(parseMailto("mailto:u@x.com%0D%0ABcc:evil@x.com")).toBeNull();
    expect(parseMailto("mailto:u@x.com?body=a%0Ab")).toBeNull();
  });

  it("rejects missing @ and malformed escapes", () => {
    expect(parseMailto("mailto:nobody")).toBeNull();
    expect(parseMailto("mailto:u@x.com?subject=%E0%A4%A")).toBeNull();
  });
});

describe("parseMailto: query and scheme", () => {
  it("ignores recipients, unknown fields and empty pairs in the query", () => {
    expect(
      parseMailto(
        "mailto:u@x.com?to=a@y.com&cc=b@y.com&&bcc=c@y.com&subject&BODY=bye",
      ),
    ).toEqual({ to: "u@x.com", subject: "unsubscribe", body: "bye" });
  });

  it("rejects other schemes", () => {
    expect(parseMailto("https://x.com/u@x.com")).toBeNull();
  });

  it("accepts non-ASCII text, C1 controls included", () => {
    expect(parseMailto("mailto:u@x.com?subject=%C2%85d%C3%A9")).toEqual({
      to: "u@x.com",
      subject: "\u0085dé",
      body: "unsubscribe",
    });
  });
});
