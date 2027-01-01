import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Express } from "express";
import request from "supertest";
import type { Response } from "supertest";
import { expect, vi } from "vitest";
import { createApp } from "../../server/app";
import { GoogleAuth } from "../../server/auth/google";
import { loadConfig } from "../../server/config";
import {
  FakeGmailClient,
  fakeMessage,
  type FakeMessageSpec,
} from "../../server/gmail/fake";
import { JobRegistry } from "../../server/jobs";
import { HistoryStore } from "../../server/store/history";
import { TokenStore } from "../../server/store/tokens";
import type { MethodOutcome } from "../../server/unsub/methods";
import type { Job, ScanResult, StatusResponse } from "../../shared/types";
import { deferred, present } from "./values";

export const NOW = 1_700_000_000_000;
const now = () => NOW;
export const HOST = "127.0.0.1:3000";
const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const POLL_ATTEMPTS = 400;
const POLL_MS = 5;

export const SHOP_SENDER = "news@shop.example";
export const BLOG_SENDER = "hi@blog.example";
export const LINK_ONLY_SENDER = "links@web.example";
/** In no mailbox. */
export const STRANGER = "nobody@else.example";

const SHOP: FakeMessageSpec = {
  id: "s1",
  from: `Shop <${SHOP_SENDER}>`,
  daysAgo: 1,
};
const SHOP_OLDER: FakeMessageSpec = {
  id: "s2",
  from: `Shop <${SHOP_SENDER}>`,
  daysAgo: 3,
};
const BLOG: FakeMessageSpec = {
  id: "b1",
  from: `Blog <${BLOG_SENDER}>`,
  daysAgo: 2,
};
export const LINK_ONLY: FakeMessageSpec = {
  id: "l1",
  from: `Links <${LINK_ONLY_SENDER}>`,
  daysAgo: 1,
  listUnsubscribe: "<http://web.example/prefs>",
  oneClick: false,
};

/**
 * A default fakeMessage sender: https one-click plus mailto.
 *
 * @param n - Makes the id and the address unique.
 * @returns One message from that sender.
 */
export const oneClickSpec = (n: number): FakeMessageSpec => ({
  id: `o${String(n)}`,
  from: `Offers ${String(n)} <deals@offers${String(n)}.example>`,
  daysAgo: 1,
});

/**
 * A sender that can only be unsubscribed by email.
 *
 * @param n - Makes the id and the address unique.
 * @returns One message from that sender.
 */
export const mailtoOnlySpec = (n: number): FakeMessageSpec => ({
  id: `m${String(n)}`,
  from: `List ${String(n)} <list@mail${String(n)}.example>`,
  daysAgo: 1,
  listUnsubscribe: `<mailto:unsub@mail${String(n)}.example>`,
  oneClick: false,
});

/**
 * The address the API knows a spec by.
 *
 * @param spec - Its From header must have an angle address.
 * @returns The bare address.
 */
export const senderOf = (spec: FakeMessageSpec): string =>
  present(/<([^>]+)>/.exec(spec.from)?.[1], `address in ${spec.from}`);

/**
 * Talks to the app the way the UI does: right Host, JSON bodies, and answers in their shared types.
 *
 * @param app - Called directly, without a listening server.
 * @returns Raw requests, plus typed reads of the two things tests look at most.
 */
function client(app: Express) {
  const get = (path: string) =>
    request(app)
      .get(path)
      .set("Host", HOST)
      .set("Content-Type", "application/json");
  return {
    get,
    post: (path: string, body: object = {}) =>
      request(app)
        .post(path)
        .set("Host", HOST)
        .set("Content-Type", "application/json")
        .send(body),
    status: async () => (await get("/api/status")).body as StatusResponse,
    latestScan: async () => (await get("/api/scan/latest")).body as ScanResult,
  };
}

type Client = ReturnType<typeof client>;
type Mode = "demo" | "google" | "unconfigured";

const MODE_ENV: Record<Mode, NodeJS.ProcessEnv> = {
  demo: { FAKE_GMAIL: "1" },
  google: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
  unconfigured: {},
};

/**
 * Builds the app on a fake mailbox, stores in a fresh temp dir and a fixed clock.
 *
 * @param mode - Decides the config only; the mailbox is fake in every mode.
 * @param specs - The mailbox's messages.
 * @param createAuth - Given the temp dir, where tokens.json belongs.
 * @returns The app, a client for it, and the collaborators to spy on.
 */
async function build<A extends GoogleAuth | undefined>(
  mode: Mode,
  specs: FakeMessageSpec[] | undefined,
  createAuth: (dir: string) => A,
) {
  const dir = await mkdtemp(join(tmpdir(), "app-test-"));
  const config = loadConfig(
    { PORT: "3000", DATA_DIR: dir, ...MODE_ENV[mode] },
    [],
    dir,
  );
  const auth = createAuth(dir);
  const gmail = new FakeGmailClient({
    now,
    messages: (specs ?? [SHOP, SHOP_OLDER, BLOG, LINK_ONLY]).map((s) =>
      fakeMessage(s, NOW),
    ),
  });
  const history = await HistoryStore.open(join(dir, "history.json"));
  const jobs = new JobRegistry({ now });
  const postOneClick = vi
    .fn<(url: string) => Promise<MethodOutcome>>()
    .mockResolvedValue({ ok: true, detail: "HTTP 200" });
  const demoReset = vi.fn<() => Promise<void>>().mockResolvedValue();
  const app = createApp({
    config,
    gmail,
    auth,
    history,
    jobs,
    checkUrl: () => Promise.resolve({ ok: true }),
    postOneClick,
    now,
    demoReset,
  });
  return {
    app,
    auth,
    gmail,
    history,
    jobs,
    postOneClick,
    demoReset,
    ...client(app),
  };
}

/**
 * The app without Google: in demo mode, where everyone is signed in, or with OAuth not configured.
 *
 * @param opts - Defaults to demo mode with four messages from three senders.
 * @param opts.specs - Replaces the default mailbox.
 * @param opts.mode - "unconfigured" leaves the Gmail routes closed.
 * @returns The app, a client for it, and the collaborators to spy on.
 */
export const setup = (
  opts: { specs?: FakeMessageSpec[]; mode?: "demo" | "unconfigured" } = {},
) => build(opts.mode ?? "demo", opts.specs, () => undefined);

/**
 * The app with a real GoogleAuth on an empty token store, so signed out until `signIn`.
 *
 * @param opts - Defaults to four messages from three senders.
 * @param opts.specs - Replaces the default mailbox.
 * @returns What `setup` returns, plus the auth object and ways to change its credentials.
 */
export async function setupGoogle(opts: { specs?: FakeMessageSpec[] } = {}) {
  const t = await build(
    "google",
    opts.specs,
    (dir) =>
      new GoogleAuth({
        clientId: "id",
        clientSecret: "secret",
        redirectUri: `http://${HOST}/api/auth/callback`,
        tokens: new TokenStore(join(dir, "tokens.json")),
        now,
      }),
  );
  const { client: oauth } = t.auth;
  return {
    ...t,
    signIn: (refreshToken = "r1") => {
      oauth.setCredentials({ refresh_token: refreshToken });
    },
    // Logout without the revoke call, which would go to Google.
    stubLogout: () =>
      vi.spyOn(t.auth, "logout").mockImplementation(() => {
        oauth.setCredentials({});
        return Promise.resolve();
      }),
  };
}

/**
 * Reads the id out of a 202 answer, or the running job's id out of a 409.
 *
 * @param r - The answer to POST /api/scan or /api/unsubscribe.
 * @returns The id to poll.
 */
export function jobIdOf(r: Response): string {
  const { jobId } = r.body as { jobId?: unknown };
  if (typeof jobId !== "string") throw new Error(`no jobId in ${r.text}`);
  return jobId;
}

/**
 * Polls like the UI does, until the job finishes or gets far enough.
 *
 * @param c - The app's client.
 * @param id - From `jobIdOf`.
 * @param until - Stops the polling early; by default the job must finish.
 * @returns The job as the API last answered it.
 */
export async function pollJob(
  c: Client,
  id: string,
  until: (j: Job) => boolean = (j) => j.state !== "running",
): Promise<Job> {
  for (let i = 0; i < POLL_ATTEMPTS; i++) {
    const r = await c.get(`/api/jobs/${id}`);
    expect(r.status).toBe(HTTP_OK);
    const job = r.body as Job;
    if (until(job)) return job;
    await new Promise((res) => setTimeout(res, POLL_MS));
  }
  throw new Error(`job ${id} did not reach the expected state`);
}

/**
 * Runs a whole scan, as most unsubscribe tests need one first.
 *
 * @param c - The app's client; it must be signed in.
 * @returns The finished scan.
 */
export async function scan(c: Client): Promise<ScanResult> {
  const r = await c.post("/api/scan");
  expect(r.status).toBe(HTTP_ACCEPTED);
  expect((await pollJob(c, jobIdOf(r))).state).toBe("done");
  return c.latestScan();
}

/**
 * Finds one sender's line in a scan.
 *
 * @param s - Usually fresh from `latestScan`, as jobs update the rows.
 * @param sender - The bare address.
 * @returns The line, or undefined if the sender isn't in the scan.
 */
export const row = (s: ScanResult, sender: string) =>
  s.subscriptions.find((x) => x.sender === sender);

/**
 * Collects the jobs started from now on. They stay observable after the session, and so the registry,
 * has forgotten them.
 *
 * @param jobs - The app's registry; it keeps working as before.
 * @returns A lookup by start order.
 */
export function watchJobs(jobs: JobRegistry): (i: number) => Job {
  const start = vi.spyOn(jobs, "start");
  return (i) => {
    const started = present(start.mock.results[i], `job ${String(i)}`);
    if (started.type !== "return" || !started.value.ok)
      throw new Error("job did not start");
    return started.value.job;
  };
}

/**
 * Makes every one-click POST wait until the test answers it.
 *
 * @param postOneClick - The app's mock for the POST.
 * @returns The waiting calls in order; the list grows as more come in.
 */
export function holdOneClicks(
  postOneClick: Awaited<ReturnType<typeof setup>>["postOneClick"],
): ReturnType<typeof deferred<MethodOutcome>>[] {
  const posts: ReturnType<typeof deferred<MethodOutcome>>[] = [];
  postOneClick.mockImplementation(() => {
    const d = deferred<MethodOutcome>();
    posts.push(d);
    return d.promise;
  });
  return posts;
}
