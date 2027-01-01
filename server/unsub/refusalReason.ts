import { STATUS_CODES } from "node:http";
import type { Response } from "undici";

const HTTP_BAD_REQUEST = 400;
const MAX_REASON_BYTES = 4096;
const MAX_REASON_CHARS = 200;

/**
 * Why a one-click wasn't accepted, in the server's words when it sent plain text or a JSON message.
 *
 * @param res - An answer outside 2xx; its body is read or discarded here.
 * @returns One short line; empty when the server said nothing more than its status code.
 */
export async function refusalReason(res: Response): Promise<string> {
  // RFC 8058 forbids redirects: one may lead to a sign-in or error page, so it confirms nothing.
  if (res.status < HTTP_BAD_REQUEST) {
    void res.body?.cancel().catch(() => {});
    return "redirect, not confirmed";
  }
  const type = res.headers.get("content-type") ?? "";
  const text = await readStart(res).catch(() => "");
  let message = "";
  if (/\bjson\b/i.test(type)) message = jsonMessage(text);
  else if (/^text\/plain\b/i.test(type)) message = text;
  const line = message.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (line === STATUS_CODES[res.status]) return "";
  return line.length > MAX_REASON_CHARS
    ? `${line.slice(0, MAX_REASON_CHARS)}…`
    : line;
}

/**
 * The first bytes of a body; the rest is never downloaded, as the server may send any amount.
 *
 * @param res - Its body is used up or abandoned here.
 * @returns At most MAX_REASON_BYTES, as text.
 */
async function readStart(res: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_REASON_BYTES) break;
  }
  return Buffer.concat(chunks).toString("utf8", 0, MAX_REASON_BYTES);
}

/**
 * The text that common JSON error bodies carry.
 *
 * @param text - Possibly cut off, and so not valid JSON.
 * @returns Empty when there is no such text.
 */
function jsonMessage(text: string): string {
  try {
    const body = JSON.parse(text) as Record<string, unknown> | null;
    const fields = [body?.["message"], body?.["error"], body?.["detail"]];
    return fields.find((v) => typeof v === "string") ?? "";
  } catch {
    return "";
  }
}
