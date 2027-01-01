import type { Method, UnsubTargets } from "../../shared/types.js";
import type { MessageMeta } from "../gmail/types.js";

const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
type EncodedWordMatch = [
  word: string,
  charset: string,
  encoding: string,
  text: string,
];

const HEX_BYTE = /^[0-9a-fA-F]{2}$/;
const HEX_BYTE_LENGTH = 2;

/**
 * Undoes RFC 2047 "Q" encoding.
 *
 * @param text - `_` stands for a space, `=XX` for a byte; a malformed escape is kept literally.
 * @returns The raw bytes, still in the word's charset.
 */
function decodeQ(text: string): Buffer {
  const bytes: number[] = [];
  const t = text.replace(/_/g, " ");
  for (let i = 0; i < t.length; i++) {
    const hex = t.slice(i + 1, i + 1 + HEX_BYTE_LENGTH);
    if (t[i] === "=" && HEX_BYTE.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += HEX_BYTE_LENGTH;
    } else {
      bytes.push(...Buffer.from(t.charAt(i), "utf8"));
    }
  }
  return Buffer.from(bytes);
}

/**
 * Decodes one encoded word.
 *
 * @param match - ENCODED_WORD's match; the encoding is "B" or "Q" in either case.
 * @returns The text, read as UTF-8 when the charset is unknown.
 */
function decodeWord(match: EncodedWordMatch): string {
  const [, charset, encoding, text] = match;
  const bytes =
    encoding.toUpperCase() === "B"
      ? Buffer.from(text, "base64")
      : decodeQ(text);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/**
 * Decodes RFC 2047 encoded words; text without encoded words is returned unchanged.
 *
 * @param s - An unfolded header value.
 * @returns The text to show, with the space between adjacent encoded words removed.
 */
export function decodeRfc2047(s: string): string {
  const joined = s.replace(
    /(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g,
    "$1",
  );
  return joined.replace(ENCODED_WORD, (...match: EncodedWordMatch) =>
    decodeWord(match),
  );
}

/** One address without a display name or angle brackets. */
const BARE_ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+$/;

/** C0 controls and DEL: CR/LF would inject headers, the rest has no business in an unsubscribe email. */
const CONTROL_CHAR = /(?=\p{ASCII})\p{Cc}/u;

/**
 * Manual parse: `+` is literal in mailto, so URLSearchParams must not be used.
 *
 * @param query - The part after `?`. Throws URIError on a malformed escape.
 * @returns The last value of each field, empty when absent; all other fields are ignored.
 */
function parseMailtoQuery(query: string): { subject: string; body: string } {
  const fields = { subject: "", body: "" };
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decodeURIComponent(
      eq === -1 ? pair : pair.slice(0, eq),
    ).toLowerCase();
    const value = eq === -1 ? "" : decodeURIComponent(pair.slice(eq + 1));
    if (key === "subject" || key === "body") fields[key] = value;
  }
  return fields;
}

/**
 * The URI comes from a sender-controlled header (no DKIM gate applies to mailto), so it must name
 * exactly one plain address: a list (`a@x,b@y`, `;`) would send mail from the user's account to
 * people the confirm dialog never showed. Recipients in the query (`to=`, `cc=`, `bcc=`) are ignored.
 *
 * @param mailto - The whole URI, still percent-encoded.
 * @returns The email to send, or null when it must not be sent. Empty fields say "unsubscribe".
 */
export function parseMailto(
  mailto: string,
): { to: string; subject: string; body: string } | null {
  if (!/^mailto:/i.test(mailto)) return null;
  const rest = mailto.slice("mailto:".length);
  const q = rest.indexOf("?");
  const rawTo = q === -1 ? rest : rest.slice(0, q);
  const query = q === -1 ? "" : rest.slice(q + 1);
  let to: string;
  let fields: { subject: string; body: string };
  try {
    to = decodeURIComponent(rawTo);
    fields = parseMailtoQuery(query);
  } catch {
    return null;
  }
  const subject = fields.subject || "unsubscribe";
  const body = fields.body || "unsubscribe";
  if ([to, subject, body].some((s) => CONTROL_CHAR.test(s))) return null;
  if (/[,;]/.test(to) || !BARE_ADDRESS.test(to)) return null;
  return { to, subject, body };
}

/**
 * Splits a From header into its display name and address.
 *
 * @param raw - The header value, possibly folded and with encoded words.
 * @returns The address lowercased, as it is the grouping key. Null without one plain address.
 */
export function parseFrom(
  raw: string | undefined,
): { name: string; address: string } | null {
  if (!raw) return null;
  const s = raw.replace(/\s+/g, " ").trim();
  const [, displayName = "", angleAddress = s] =
    /^(.*)<([^<>]*)>\s*$/.exec(s) ?? [];
  let name = displayName.trim();
  const address = angleAddress.trim();
  if (!BARE_ADDRESS.test(address)) return null;
  if (name.startsWith('"') && name.endsWith('"') && name.length > 1) {
    name = name.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return { name: decodeRfc2047(name).trim(), address: address.toLowerCase() };
}

/**
 * Picks the usable targets from a List-Unsubscribe header.
 *
 * @param raw - URIs in angle brackets; a comma-separated list without brackets is accepted too.
 * @returns The first URI of each kind. `webUrl` prefers https over http.
 */
export function parseListUnsubscribe(raw: string | undefined): {
  httpsUrl?: string;
  webUrl?: string;
  mailto?: string;
} {
  if (!raw) return {};
  const bracketed = raw.match(/<[^<>]*>/g);
  const items = bracketed?.map((uri) => uri.slice(1, -1)) ?? raw.split(",");
  let httpsUrl: string | undefined;
  let httpUrl: string | undefined;
  let mailto: string | undefined;
  for (const item of items) {
    const uri = item.replace(/\s+/g, "");
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(uri)?.[1]?.toLowerCase();
    if (scheme === "https") httpsUrl ??= uri;
    else if (scheme === "http") httpUrl ??= uri;
    // Only a mailto the unsubscribe step can actually send (one plain address) counts; try the next otherwise.
    else if (scheme === "mailto" && !mailto && parseMailto(uri)) mailto = uri;
  }
  const out: { httpsUrl?: string; webUrl?: string; mailto?: string } = {};
  if (httpsUrl) out.httpsUrl = httpsUrl;
  const webUrl = httpsUrl ?? httpUrl;
  if (webUrl) out.webUrl = webUrl;
  if (mailto) out.mailto = mailto;
  return out;
}

/**
 * Checks the List-Unsubscribe-Post header that RFC 8058 requires for one-click.
 *
 * @param raw - Undefined when the message has no such header.
 * @returns True only for the one value the RFC defines, in any case.
 */
export function isOneClickPost(raw: string | undefined): boolean {
  return (
    raw !== undefined &&
    raw.trim().toLowerCase() === "list-unsubscribe=one-click"
  );
}

const TRUSTED_AUTHSERV_ID = "mx.google.com";

/**
 * Lists the domains whose DKIM signature Gmail itself verified.
 *
 * @param authResults - Results from any other server are ignored, as a sender can forge them.
 * @returns Lowercased domains from `header.d=` and `header.i=`.
 */
function passingDkimDomains(authResults: string[]): string[] {
  const domains: string[] = [];
  for (const value of authResults) {
    const [authservId, ...segments] = value.split(";");
    if (authservId?.trim().toLowerCase() !== TRUSTED_AUTHSERV_ID) continue;
    for (const seg of segments) {
      const t = seg.trim().toLowerCase();
      if (!t.startsWith("dkim=pass")) continue;
      for (const [, domain] of t.matchAll(
        /header\.[id]=(?:[^\s;@]*@)?([^\s;@]+)/g,
      ))
        if (domain !== undefined) domains.push(domain);
    }
  }
  return domains;
}

/**
 * Reads the two DKIM-Signature tags the one-click gate needs.
 *
 * @param sig - The header value, possibly folded.
 * @returns The signing domain (d) and signed header names (h), lowercased. Null if one is missing.
 */
function parseDkimSignature(sig: string): { d: string; h: string[] } | null {
  let d: string | undefined;
  let h: string[] | undefined;
  for (const part of sig.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const tag = part.slice(0, eq).trim().toLowerCase();
    const value = part.slice(eq + 1).replace(/\s+/g, "");
    if (tag === "d") d = value.toLowerCase();
    else if (tag === "h") h = value.toLowerCase().split(":");
  }
  return d && h ? { d, h } : null;
}

/**
 * The RFC 8058 gate: a verified DKIM signature must cover both unsubscribe headers, otherwise
 * anyone relaying the message could have added the URL.
 *
 * @param dkimSignatures - The message's DKIM-Signature headers, not trusted on their own.
 * @param authResults - Authentication-Results, which say which domains really passed.
 * @returns Whether some signature covers both headers and its domain passed.
 */
export function dkimCoversListUnsubscribe(
  dkimSignatures: string[],
  authResults: string[],
): boolean {
  const passing = passingDkimDomains(authResults);
  if (passing.length === 0) return false;
  return dkimSignatures.some((raw) => {
    const sig = parseDkimSignature(raw);
    if (
      !sig ||
      !sig.h.includes("list-unsubscribe") ||
      !sig.h.includes("list-unsubscribe-post")
    )
      return false;
    return passing.some((p) => p === sig.d || p.endsWith("." + sig.d));
  });
}

export interface AnalyzedMessage {
  id: string;
  internalDate: number;
  sender: string;
  name: string;
  subject: string;
  method: Method;
  targets: UnsubTargets;
}

/**
 * Turns one message's headers into what the scan needs to know about its sender.
 *
 * @param meta - Metadata with the METADATA_HEADERS.
 * @returns Null without a readable sender or a usable unsubscribe target.
 */
export function analyzeMessage(meta: MessageMeta): AnalyzedMessage | null {
  const h = meta.headers;
  const from = parseFrom(h["from"]?.[0]);
  if (!from) return null;
  const parsed = parseListUnsubscribe(h["list-unsubscribe"]?.join(","));
  if (!parsed.webUrl && !parsed.mailto) return null;

  const eligible =
    isOneClickPost(h["list-unsubscribe-post"]?.[0]) &&
    parsed.httpsUrl !== undefined &&
    dkimCoversListUnsubscribe(
      h["dkim-signature"] ?? [],
      h["authentication-results"] ?? [],
    );

  const targets: UnsubTargets = {};
  if (eligible && parsed.httpsUrl) targets.oneClickUrl = parsed.httpsUrl;
  if (parsed.mailto) targets.mailto = parsed.mailto;
  if (parsed.webUrl) targets.webUrl = parsed.webUrl;

  const method: Method = eligible
    ? "one-click"
    : parsed.mailto
      ? "mailto"
      : "manual";
  return {
    id: meta.id,
    internalDate: meta.internalDate,
    sender: from.address,
    name: from.name,
    subject: decodeRfc2047(
      (h["subject"]?.[0] ?? "").replace(/\s+/g, " ").trim(),
    ),
    method,
    targets,
  };
}
