import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  FakeGmailClient,
  fakeMessage,
  type FakeMessageSpec,
} from "../../server/gmail/fake";
import { scanMailbox } from "../../server/scan/scanner";
import { HistoryStore } from "../../server/store/history";

const NOW = 1_700_000_000_000;
const now = () => NOW;
const gmailWith = (...specs: FakeMessageSpec[]) =>
  new FakeGmailClient({ now, messages: specs.map((s) => fakeMessage(s, NOW)) });

let history: HistoryStore;
beforeEach(async () => {
  history = await HistoryStore.open(
    join(await mkdtemp(join(tmpdir(), "scanner-test-")), "history.json"),
  );
});

describe("scanMailbox: several names on one address", () => {
  const from = (name: string, daysAgo: number): FakeMessageSpec => ({
    id: String(daysAgo),
    from: `${name} <notifications@forge.example>`,
    daysAgo,
  });

  it("lists the other names newest first, ignoring case and missing names", async () => {
    const gmail = gmailWith(
      from("Ana", 1),
      from("Ben", 3),
      from("Cleo", 2),
      from("ANA", 4),
      from("ben", 5),
      from("", 6),
    );
    const { subscriptions } = await scanMailbox({ gmail, history, now });
    expect(subscriptions).toMatchObject([
      { name: "Ana", otherNames: ["Cleo", "Ben"], count: 6 },
    ]);
  });

  it("has no other names when only their case differs", async () => {
    const gmail = gmailWith(from("Shop", 1), from("shop", 2));
    const { subscriptions } = await scanMailbox({ gmail, history, now });
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0]).not.toHaveProperty("otherNames");
  });
});
