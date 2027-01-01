import { describe, expect, it, vi } from "vitest";
import { AuthExpiredError } from "../server/gmail/types";
import {
  holdOneClicks,
  jobIdOf,
  LINK_ONLY,
  mailtoOnlySpec,
  oneClickSpec,
  scan,
  senderOf,
  setupGoogle,
  watchJobs,
} from "./support/app";
import { deferred } from "./support/values";

const LOGOUT = "/api/auth/logout";

describe("a scan still running at a new sign-in", () => {
  it("a scan still running at a new sign-in is stopped and can't restore its result", async () => {
    const t = await setupGoogle();
    t.signIn();
    vi.spyOn(t.auth, "handleCallback").mockImplementation(() => {
      t.signIn("r2");
      return Promise.resolve();
    });
    const markExpired = vi.spyOn(t.auth, "markExpired");
    const job = watchJobs(t.jobs);
    const gate = deferred<string[]>();
    vi.spyOn(t.gmail, "listMessageIds").mockImplementationOnce(
      () => gate.promise,
    );
    const metadata = vi.spyOn(t.gmail, "getMessageMetadata");

    const first = await t.post("/api/scan");
    expect((await t.status()).activeJobId).toBe(jobIdOf(first));
    expect((await t.get("/api/auth/callback?code=c2&state=s2")).status).toBe(
      302,
    );
    expect((await t.status()).activeJobId).toBeUndefined();

    gate.resolve(["s1"]);
    await vi.waitFor(() => {
      expect(job(0).state).not.toBe("running");
    });
    expect(metadata).not.toHaveBeenCalled();
    expect(markExpired).not.toHaveBeenCalled();
    expect(await t.status()).toMatchObject({ signedIn: true, hasScan: false });
    expect((await t.post("/api/scan")).status).toBe(202);
  });
});

describe("an email lookup still running at a new sign-in", () => {
  it("can't sign the new session out when it fails as expired", async () => {
    const t = await setupGoogle();
    t.signIn();
    vi.spyOn(t.auth, "handleCallback").mockImplementation(() => {
      t.signIn("r2");
      return Promise.resolve();
    });
    const lookup = deferred<string>();
    const getEmail = vi
      .spyOn(t.gmail, "getProfileEmail")
      .mockImplementationOnce(() => lookup.promise);

    const oldStatus = t.status();
    await vi.waitFor(() => {
      expect(getEmail).toHaveBeenCalledTimes(1);
    });
    await t.get("/api/auth/callback?code=c2&state=s2");
    lookup.reject(new AuthExpiredError());
    await oldStatus;

    const status = await t.status();
    expect(status.signedIn).toBe(true);
    expect(status.authError).toBeUndefined();
  });
});

describe("a scan still running at logout", () => {
  it("a scan still running at logout neither restores its result nor marks the sign-in expired", async () => {
    const t = await setupGoogle();
    t.signIn();
    t.stubLogout();
    const markExpired = vi.spyOn(t.auth, "markExpired");
    const job = watchJobs(t.jobs);
    const firstList = deferred<string[]>();
    const secondList = deferred<string[]>();
    const listIds = vi
      .spyOn(t.gmail, "listMessageIds")
      .mockImplementationOnce(() => firstList.promise)
      .mockImplementationOnce(() => secondList.promise);
    const metadata = vi.spyOn(t.gmail, "getMessageMetadata");

    // Sign in again after logout so a stale result would be visible.
    await t.post("/api/scan");
    await t.post(LOGOUT);
    t.signIn("r2");
    firstList.resolve(["s1"]);
    await vi.waitFor(() => {
      expect(job(0).state).not.toBe("running");
    });
    expect(metadata).not.toHaveBeenCalled(); // The in-flight list result is dropped; the stale scan reads nothing more
    expect((await t.status()).hasScan).toBe(false);

    await t.post("/api/scan");
    expect(listIds).toHaveBeenCalledTimes(2);
    await t.post(LOGOUT);
    secondList.reject(new AuthExpiredError());
    await vi.waitFor(() => {
      expect(job(1).state).toBe("error");
    });
    expect(markExpired).not.toHaveBeenCalled();
    expect((await t.status()).authError).toBeUndefined();
  });
});

describe("an unsubscribe still running at logout", () => {
  it("logout stops a running unsubscribe: in-flight results are dropped, nothing more is sent, cleaned up or recorded", async () => {
    const specs = [
      ...[1, 2, 3].map(oneClickSpec),
      ...[1, 2].map(mailtoOnlySpec),
      LINK_ONLY,
      oneClickSpec(4),
    ];
    const t = await setupGoogle({ specs });
    t.signIn();
    t.stubLogout();
    const markExpired = vi.spyOn(t.auth, "markExpired");
    await scan(t);

    const posts = holdOneClicks(t.postOneClick);
    const mailGate = deferred<undefined>();
    const sendRaw = vi
      .spyOn(t.gmail, "sendRaw")
      .mockImplementationOnce(() => mailGate.promise);
    const listIds = vi.spyOn(t.gmail, "listMessageIds");
    const archive = vi.spyOn(t.gmail, "archive");
    const historySet = vi.spyOn(t.history, "set");
    const job = watchJobs(t.jobs);

    const r = await t.post("/api/unsubscribe", {
      senders: specs.map(senderOf),
      cleanup: "archive",
    });
    expect(r.status).toBe(202);
    // All four workers are now waiting: three one-click POSTs and one mailto send.
    await vi.waitFor(() => {
      expect(posts).toHaveLength(3);
      expect(sendRaw).toHaveBeenCalledTimes(1);
    });

    await t.post(LOGOUT);
    expect((await t.status()).activeJobId).toBeUndefined();
    // Signed in again (possibly as another account) before the old job drains.
    t.signIn("r2");
    t.postOneClick.mockResolvedValue({ ok: true, detail: "HTTP 200" });
    for (const d of posts) d.resolve({ ok: true, detail: "HTTP 200" });
    // What google-auth-library throws once logout has emptied the credentials: not an auth error.
    mailGate.reject(
      new Error(
        "No access, refresh token, API key or refresh handler callback is set.",
      ),
    );
    await vi.waitFor(() => {
      expect(job(0).state).not.toBe("running");
    });

    expect(historySet).not.toHaveBeenCalled();
    expect(t.history.all()).toEqual({});
    expect(t.postOneClick).toHaveBeenCalledTimes(3);
    expect(sendRaw).toHaveBeenCalledTimes(1);
    expect(t.gmail.sent).toEqual([]);
    expect(listIds).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
    expect(markExpired).not.toHaveBeenCalled();
    expect(await t.status()).toMatchObject({ signedIn: true, hasScan: false });
  });
});

describe("Gmail calls that wait for a retry at logout", () => {
  it("are cancelled before the account's credentials change", async () => {
    const t = await setupGoogle();
    t.signIn();
    const logout = t.stubLogout();
    const cancelPending = vi.fn();
    Object.assign(t.gmail, { cancelPending });
    await t.post(LOGOUT);
    expect(cancelPending).toHaveBeenCalledExactlyOnceWith(
      expect.any(AuthExpiredError),
    );
    expect(cancelPending).toHaveBeenCalledBefore(logout);
  });
});
