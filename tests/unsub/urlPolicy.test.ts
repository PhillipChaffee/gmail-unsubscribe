import dns from "node:dns/promises";
import { describe, expect, it, vi } from "vitest";
import { checkOneClickUrl, isBlockedIp } from "../../server/unsub/urlPolicy";

const resolveTo = (...addresses: string[]) => ({
  resolve: () => Promise.resolve(addresses),
});
const PUBLIC_IP = "93.184.216.34";
const publicHost = resolveTo(PUBLIC_IP);
const PRIVATE = { ok: false, reason: "private address" };
const EVIL_URL = "https://evil.example/";

describe("checkOneClickUrl", () => {
  it("allows public https host", async () => {
    expect(
      await checkOneClickUrl("https://example.com/unsub?x=1", publicHost),
    ).toEqual({ ok: true });
  });

  it("rejects http", async () => {
    expect(await checkOneClickUrl("http://example.com/", publicHost)).toEqual({
      ok: false,
      reason: "not https",
    });
  });

  it("rejects unparseable URLs", async () => {
    expect(await checkOneClickUrl("not a url", publicHost)).toEqual({
      ok: false,
      reason: "invalid URL",
    });
  });

  it("rejects user:pass@", async () => {
    expect(
      await checkOneClickUrl("https://user:pass@example.com/", publicHost),
    ).toEqual({
      ok: false,
      reason: "credentials in URL",
    });
  });

  it("rejects localhost and foo.localhost", async () => {
    for (const u of ["https://localhost/", "https://foo.localhost/"]) {
      expect(await checkOneClickUrl(u, publicHost)).toEqual({
        ok: false,
        reason: "local host",
      });
    }
  });

  it("allowPrefixes admits http://127.0.0.1:3100/__fake/", async () => {
    const r = await checkOneClickUrl("http://127.0.0.1:3100/__fake/unsub/1", {
      allowPrefixes: ["http://127.0.0.1:3100/__fake/"],
    });
    expect(r).toEqual({ ok: true });
    expect(
      (
        await checkOneClickUrl("http://127.0.0.1:3100/other", {
          allowPrefixes: ["http://127.0.0.1:3100/__fake/"],
        })
      ).ok,
    ).toBe(false);
  });
});

describe("checkOneClickUrl: resolved addresses", () => {
  it("rejects private IP literals", async () => {
    const urls = [
      "https://127.0.0.1/",
      "https://10.1.2.3/",
      "https://[::1]/",
      "https://[fe80::1]/",
      "https://169.254.169.254/",
    ];
    for (const u of urls) {
      expect(await checkOneClickUrl(u, publicHost), u).toEqual(PRIVATE);
    }
  });

  it("rejects host resolving to 192.168.1.10", async () => {
    expect(await checkOneClickUrl(EVIL_URL, resolveTo("192.168.1.10"))).toEqual(
      PRIVATE,
    );
  });

  it("rejects host resolving to ::ffff:10.0.0.1", async () => {
    expect(
      await checkOneClickUrl(EVIL_URL, resolveTo("::ffff:10.0.0.1")),
    ).toEqual(PRIVATE);
  });

  it("rejects when any resolved address is blocked", async () => {
    expect(
      await checkOneClickUrl(EVIL_URL, resolveTo(PUBLIC_IP, "10.0.0.1")),
    ).toEqual(PRIVATE);
  });

  it("DNS failure gives reason DNS lookup failed", async () => {
    const resolve = () => Promise.reject(new Error("ENOTFOUND"));
    expect(
      await checkOneClickUrl("https://nope.example/", { resolve }),
    ).toEqual({ ok: false, reason: "DNS lookup failed" });
  });
});

describe("checkOneClickUrl: addresses in and behind the host", () => {
  it("allows public IP literals without resolving them", async () => {
    const resolve = vi.fn(() => Promise.resolve(["10.0.0.1"]));
    for (const u of ["https://8.8.8.8/", "https://[2606:4700::1111]/"])
      expect(await checkOneClickUrl(u, { resolve }), u).toEqual({ ok: true });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("rejects an IPv4-mapped literal of a private address", async () => {
    expect(
      await checkOneClickUrl("https://[::ffff:10.0.0.1]/", publicHost),
    ).toEqual(PRIVATE);
  });

  it("a host without addresses counts as a failed lookup", async () => {
    expect(await checkOneClickUrl(EVIL_URL, resolveTo())).toEqual({
      ok: false,
      reason: "DNS lookup failed",
    });
  });

  it("checks every address the system resolver returns by default", async () => {
    const lookup = vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: PUBLIC_IP, family: 4 },
      { address: "::1", family: 6 },
    ] as never);
    expect(await checkOneClickUrl(EVIL_URL)).toEqual(PRIVATE);
    lookup.mockRestore();
  });
});

describe("isBlockedIp", () => {
  it("judges an IPv4-mapped address by its IPv4, in dotted and hex form", () => {
    for (const ip of [
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::FFFF:C0A8:10A",
      "[::ffff:a00:1]",
    ])
      expect(isBlockedIp(ip), ip).toBe(true);
    for (const ip of ["::ffff:8.8.8.8", "::ffff:808:808", "[::ffff:808:808]"])
      expect(isBlockedIp(ip), ip).toBe(false);
  });

  it("blocks anything that is not an IP address", () => {
    for (const ip of ["", "example.com", "256.1.1.1", "::ffff:256.1.1.1"])
      expect(isBlockedIp(ip), ip).toBe(true);
  });
});

describe("isBlockedIp: ranges", () => {
  it("covers range edges", () => {
    for (const ip of [
      "0.1.2.3",
      "100.64.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "fc00::1",
      "fd12::1",
      "ff02::1",
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    for (const ip of [
      "8.8.8.8",
      "172.32.0.1",
      "100.128.0.1",
      "2606:4700::1111",
    ]) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });

  it("blocks reserved IPv4 ranges and IPv4-compatible IPv6", () => {
    for (const ip of [
      "192.0.0.1",
      "198.18.0.1",
      "198.19.255.255",
      "240.0.0.1",
      "254.1.2.3",
      "::127.0.0.1",
      "::7f00:1",
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    for (const ip of [
      "192.0.1.1",
      "198.17.255.255",
      "198.20.0.1",
      "2001:db9::1",
    ]) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });
});
