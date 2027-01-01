import http from "node:http";
import { describe, expect, it } from "vitest";
import { gmailApi, GoogleGmailClient } from "../../server/gmail/google";
import { mapLimit } from "../../server/util/pool";
import { startQuotaServer } from "../support/quotaServer";
import { listen } from "../support/server";
import { virtualClock } from "../support/virtualClock";

describe("GoogleGmailClient against Gmail's per-minute quota", () => {
  it("reads and archives more mail than one minute allows", async () => {
    const clock = virtualClock();
    const { stats, rootUrl } = await startQuotaServer(clock.now);
    const client = new GoogleGmailClient(gmailApi({ rootUrl }), {
      retry: clock,
    });

    const ids = Array.from({ length: 1000 }, (_, i) => `m${String(i)}`);
    const read = await mapLimit(ids, 32, (id) => client.getMessageMetadata(id));
    const errors = read.flatMap((r) =>
      r.status === "rejected" ? [String(r.reason)] : [],
    );
    expect({ failed: errors.length, first: errors[0] }).toEqual({
      failed: 0,
      first: undefined,
    });
    await client.archive(ids);

    expect(stats.archived).toEqual(ids);
    expect(stats.refused).toBeGreaterThan(0);
  });

  it("waits for Gmail's Retry-After, with no hidden retries by the client library", async () => {
    const clock = virtualClock();
    const seenAt: number[] = [];
    const server = http.createServer((_req, res) => {
      seenAt.push(clock.now());
      if (seenAt.length === 1)
        res.writeHead(429, { "Retry-After": "40" }).end("{}");
      else
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end('{"messages":[{"id":"m1"}]}');
    });
    const rootUrl = `http://127.0.0.1:${String(await listen(server))}/`;
    const client = new GoogleGmailClient(gmailApi({ rootUrl }), {
      retry: { ...clock, random: () => 0 },
    });
    await expect(client.listMessageIds("q")).resolves.toEqual(["m1"]);
    expect(seenAt).toEqual([0, 40_000]);
  });
});
