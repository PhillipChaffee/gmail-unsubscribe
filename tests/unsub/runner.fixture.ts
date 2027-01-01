import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import {
  FakeGmailClient,
  fakeMessage,
  type FakeMessageSpec,
} from "../../server/gmail/fake";
import { HistoryStore } from "../../server/store/history";
import type { MethodOutcome } from "../../server/unsub/methods";
import type { RunnerDeps } from "../../server/unsub/runner";
import type { UrlCheck } from "../../server/unsub/urlPolicy";
import type { Subscription, UnsubTargets } from "../../shared/types";

export const NOW = 1_700_000_000_000;
const now = () => NOW;

export const SENDER = "news@shop.com";
export const ONE_CLICK = "https://unsub.shop.com/u/1";
export const MAILTO = "mailto:unsub@shop.com";
export const WEB = "https://shop.com/preferences";

/**
 * A scanned row that only differs in what the runner reads.
 *
 * @param sender - The row's address.
 * @param targets - Also decides the row's method, as the scan does.
 * @returns An active subscription.
 */
export const sub = (sender: string, targets: UnsubTargets): Subscription => ({
  sender,
  name: "",
  count: 1,
  lastReceived: NOW,
  latestSubject: "Weekly deals",
  method: targets.oneClickUrl
    ? "one-click"
    : targets.mailto
      ? "mailto"
      : "manual",
  targets,
  status: "active",
});

/**
 * Builds a canned postOneClick.
 *
 * @param detail - Reported to the user.
 * @param ok - False makes the runner fall back to the next method.
 * @returns A function that always answers the same.
 */
export const outcome =
  (detail: string, ok: boolean) => (): Promise<MethodOutcome> =>
    Promise.resolve({ ok, detail });

/**
 * A checkUrl that blocks nothing.
 *
 * @returns Always ok.
 */
export const allowAll = (): Promise<UrlCheck> => Promise.resolve({ ok: true });

/** A fake mailbox and an empty on-disk history, wired into the runner's dependencies. */
export class RunnerFixture {
  readonly gmail = new FakeGmailClient({ now });

  private constructor(readonly history: HistoryStore) {}

  static async open(): Promise<RunnerFixture> {
    const dir = await mkdtemp(join(tmpdir(), "runner-test-"));
    return new RunnerFixture(
      await HistoryStore.open(join(dir, "history.json")),
    );
  }

  makeDeps(overrides: Partial<RunnerDeps> = {}): RunnerDeps {
    return {
      gmail: this.gmail,
      history: this.history,
      now,
      checkUrl: vi.fn(allowAll),
      postOneClick: vi.fn(outcome("HTTP 200", true)),
      ...overrides,
    };
  }

  seed(...specs: FakeMessageSpec[]): void {
    this.gmail.reset(specs.map((s) => fakeMessage(s, NOW)));
  }

  labelsOf(id: string): string[] | undefined {
    return this.gmail.messages.get(id)?.labels;
  }

  /** Three messages from SENDER across all time (one far outside the scan window) plus one from another sender. */
  seedSenderMail(): void {
    this.seed(
      { id: "a", from: "Shop <news@shop.com>", daysAgo: 1 },
      {
        id: "b",
        from: "news@shop.com",
        daysAgo: 400,
        mentionsUnsubscribe: false,
      },
      {
        id: "c",
        from: "Shop News <NEWS@shop.com>",
        daysAgo: 90,
        labels: ["INBOX", "CATEGORY_PROMOTIONS"],
      },
      { id: "x", from: "Other <news@other.com>", daysAgo: 1 },
    );
  }
}
