import dns from "node:dns/promises";
import net from "node:net";

type Resolver = (host: string) => Promise<string[]>;
export type UrlCheck = { ok: true } | { ok: false; reason: string };
export interface UrlPolicyOptions {
  resolve?: Resolver;
  allowPrefixes?: string[];
}

const BLOCKED_IPV4 = [
  { net: "0.0.0.0", prefix: 8 },
  { net: "10.0.0.0", prefix: 8 },
  { net: "100.64.0.0", prefix: 10 },
  { net: "127.0.0.0", prefix: 8 },
  { net: "169.254.0.0", prefix: 16 },
  { net: "172.16.0.0", prefix: 12 },
  { net: "192.0.0.0", prefix: 24 }, // IETF protocol assignments
  { net: "192.168.0.0", prefix: 16 },
  { net: "198.18.0.0", prefix: 15 }, // Benchmarking
  { net: "224.0.0.0", prefix: 4 }, // Multicast
  { net: "240.0.0.0", prefix: 4 }, // Reserved, includes 255.255.255.255
];
const BLOCKED_IPV6 = [
  { net: "::", prefix: 96 }, // Unspecified, loopback and IPv4-compatible (::127.0.0.1)
  { net: "fc00::", prefix: 7 },
  { net: "fe80::", prefix: 10 },
  { net: "ff00::", prefix: 8 },
];
const blocked = new net.BlockList();
for (const range of BLOCKED_IPV4)
  blocked.addSubnet(range.net, range.prefix, "ipv4");
for (const range of BLOCKED_IPV6)
  blocked.addSubnet(range.net, range.prefix, "ipv6");

const MAPPED_DOTTED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;
const MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

const BYTE_BITS = 8;
const BYTE_MASK = 0xff;

/**
 * True for addresses that must never be fetched. Unparseable input is treated as blocked.
 *
 * @param ip - IPv4, or IPv6 with or without brackets; an IPv4-mapped one is judged as its IPv4.
 * @returns False only for a valid address outside every blocked range.
 */
export function isBlockedIp(ip: string): boolean {
  const bare = ip.startsWith("[") && ip.endsWith("]") ? ip.slice(1, -1) : ip;
  const [, dotted] = MAPPED_DOTTED.exec(bare) ?? [];
  if (dotted !== undefined) return isBlockedIp(dotted);
  const [, high, low] = MAPPED_HEX.exec(bare) ?? [];
  if (high !== undefined && low !== undefined) {
    const bytes = [high, low].flatMap((group) => {
      const value = parseInt(group, 16);
      return [value >> BYTE_BITS, value & BYTE_MASK];
    });
    return isBlockedIp(bytes.join("."));
  }
  if (net.isIP(bare) === 0) return true;
  return blocked.check(bare, net.isIPv4(bare) ? "ipv4" : "ipv6");
}

const defaultResolve: Resolver = async (host) =>
  (await dns.lookup(host, { all: true })).map((a) => a.address);

/**
 * Decides whether the server may POST to a sender-supplied URL (SSRF guard).
 *
 * @param url - Sender-controlled, from a List-Unsubscribe header.
 * @param opts - `allowPrefixes` skips every check; demo mode uses it for its own fake endpoints.
 * @returns Ok only for https to a public address; every address the host resolves to is checked.
 */
export async function checkOneClickUrl(
  url: string,
  opts: UrlPolicyOptions = {},
): Promise<UrlCheck> {
  if (opts.allowPrefixes?.some((p) => url.startsWith(p))) return { ok: true };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: "invalid URL" };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "not https" };
  if (u.username || u.password)
    return { ok: false, reason: "credentials in URL" };
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost"))
    return { ok: false, reason: "local host" };
  const bare = host.startsWith("[") ? host.slice(1, -1) : host;
  if (net.isIP(bare) !== 0) {
    return isBlockedIp(bare)
      ? { ok: false, reason: "private address" }
      : { ok: true };
  }
  let addrs: string[];
  try {
    addrs = await (opts.resolve ?? defaultResolve)(host);
  } catch {
    return { ok: false, reason: "DNS lookup failed" };
  }
  if (addrs.length === 0) return { ok: false, reason: "DNS lookup failed" };
  if (addrs.some(isBlockedIp)) return { ok: false, reason: "private address" };
  return { ok: true };
}
