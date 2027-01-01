import { SCAN_QUERY } from "../constants";
import type { GmailClient, MessageMeta } from "./types";

const DAY_MS = 86_400_000;
/** The `newer_than:30d` in SCAN_QUERY. */
const SCAN_WINDOW_DAYS = 30;

export interface FakeMessage {
  id: string;
  internalDate: number;
  headers: Record<string, string[]>;
  labels: string[];
  mentionsUnsubscribe: boolean;
}

export interface FakeMessageSpec {
  id: string;
  from: string;
  subject?: string;
  daysAgo: number;
  listUnsubscribe?: string;
  oneClick?: boolean;
  dkim?: "pass" | "fail" | "none";
  labels?: string[];
  mentionsUnsubscribe?: boolean;
}

/**
 * Small local angle-addr parser (kept independent of the scan module).
 *
 * @param from - A From header, with or without a display name.
 * @returns The lowercased address; the whole value when it has no angle brackets.
 */
function addressOf(from: string): string {
  const [, address = from] = /<([^<>]*)>/.exec(from) ?? [];
  return address.trim().toLowerCase();
}

/**
 * Builds a mailbox message whose headers a real newsletter would carry.
 *
 * @param spec - Defaults: one-click capable, passing DKIM, in the inbox, matched by SCAN_QUERY.
 * @param now - Epoch milliseconds that `daysAgo` counts back from.
 * @returns A message to seed FakeGmailClient with.
 */
export function fakeMessage(spec: FakeMessageSpec, now: number): FakeMessage {
  const domain = addressOf(spec.from).split("@")[1] ?? "example.com";
  const subject = spec.subject ?? `Newsletter ${spec.id}`;
  const dkim = spec.dkim ?? "pass";
  const headers: Record<string, string[]> = {
    from: [spec.from],
    subject: [subject],
    "list-unsubscribe": [
      spec.listUnsubscribe ??
        `<https://unsub.${domain}/u/${spec.id}>, <mailto:unsub@${domain}>`,
    ],
  };
  if (spec.oneClick ?? true)
    headers["list-unsubscribe-post"] = ["List-Unsubscribe=One-Click"];
  if (dkim !== "none") {
    headers["dkim-signature"] = [
      `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${domain}; s=default; h=from:subject:list-unsubscribe:list-unsubscribe-post; bh=ZmFrZQ==; b=ZmFrZQ==`,
    ];
    headers["authentication-results"] = [
      `mx.google.com; dkim=${dkim} header.i=@${domain} header.s=default; spf=pass smtp.mailfrom=${domain}`,
    ];
  }
  return {
    id: spec.id,
    internalDate: now - spec.daysAgo * DAY_MS,
    headers,
    labels: spec.labels ?? ["INBOX"],
    mentionsUnsubscribe: spec.mentionsUnsubscribe ?? true,
  };
}

export class FakeGmailClient implements GmailClient {
  readonly messages = new Map<string, FakeMessage>();
  readonly sent: string[] = [];
  readonly failMetadataFor = new Set<string>();
  failNext?: { method: keyof GmailClient; error: Error } | undefined;

  private readonly email: string;
  private readonly now: () => number;

  constructor(
    opts: { email?: string; messages?: FakeMessage[]; now?: () => number } = {},
  ) {
    this.email = opts.email ?? "demo@example.com";
    this.now = opts.now ?? Date.now;
    this.reset(opts.messages ?? []);
  }

  reset(messages: FakeMessage[]): void {
    this.messages.clear();
    for (const m of messages) this.messages.set(m.id, structuredClone(m));
  }

  /**
   * Answers one call the way the real client does: every failure is a rejection, never a throw.
   *
   * @param method - Fails instead when `failNext` names it.
   * @param action - Runs synchronously, so calls take effect in the order they are made.
   * @returns The action's result.
   */
  private respond<T>(method: keyof GmailClient, action: () => T): Promise<T> {
    return new Promise((resolve) => {
      if (this.failNext?.method === method) {
        const { error } = this.failNext;
        this.failNext = undefined;
        throw error;
      }
      resolve(action());
    });
  }

  /**
   * Evaluates the two query forms the app sends; any other query is a programming error.
   *
   * @param query - SCAN_QUERY, or `from:(address)`.
   * @returns The live messages it matches, in mailbox order.
   */
  private search(query: string): FakeMessage[] {
    const live = [...this.messages.values()].filter(
      (m) => !m.labels.includes("SPAM") && !m.labels.includes("TRASH"),
    );
    if (query === SCAN_QUERY) {
      const cutoff = this.now() - SCAN_WINDOW_DAYS * DAY_MS;
      return live.filter(
        (m) => m.mentionsUnsubscribe && m.internalDate >= cutoff,
      );
    }
    const [, searched] = /^from:\((.*)\)$/.exec(query) ?? [];
    if (searched === undefined)
      throw new Error(`FakeGmailClient: unsupported query "${query}"`);
    const address = searched.trim().toLowerCase();
    return live.filter(
      (m) => addressOf(m.headers["from"]?.[0] ?? "") === address,
    );
  }

  getProfileEmail(): Promise<string> {
    return this.respond("getProfileEmail", () => this.email);
  }

  listMessageIds(query: string): Promise<string[]> {
    return this.respond("listMessageIds", () =>
      this.search(query)
        .sort((a, b) => b.internalDate - a.internalDate)
        .map((m) => m.id),
    );
  }

  getMessageMetadata(id: string): Promise<MessageMeta> {
    return this.respond("getMessageMetadata", () => {
      const m = this.messages.get(id);
      if (!m || this.failMetadataFor.has(id))
        throw new Error(`FakeGmailClient: cannot read message ${id}`);
      return {
        id: m.id,
        internalDate: m.internalDate,
        headers: structuredClone(m.headers),
      };
    });
  }

  sendRaw(rfc822: string): Promise<void> {
    return this.respond("sendRaw", () => {
      this.sent.push(rfc822);
    });
  }

  archive(ids: string[]): Promise<void> {
    return this.respond("archive", () => {
      for (const id of ids) {
        const m = this.messages.get(id);
        if (m) m.labels = m.labels.filter((l) => l !== "INBOX");
      }
    });
  }

  trash(ids: string[]): Promise<void> {
    return this.respond("trash", () => {
      for (const id of ids) {
        const m = this.messages.get(id);
        if (m && !m.labels.includes("TRASH")) m.labels.push("TRASH");
      }
    });
  }
}
