import { describe, expect, it, vi } from "vitest";
import { TokenExchangeError } from "../../server/auth/google";
import { AuthExpiredError } from "../../server/gmail/types";
import {
  jobIdOf,
  LINK_ONLY_SENDER,
  pollJob,
  scan,
  setup,
  setupGoogle,
  SHOP_SENDER,
} from "../support/app";
import { present } from "../support/values";

const HTML = /^text\/html/;
const RETRY_LINK = '<a href="/api/auth/login">Try again</a>';
const LOGIN = "/api/auth/login";
const CALLBACK = "/api/auth/callback?code=c1&state=s1";

const silence = (level: "warn" | "error") =>
  vi.spyOn(console, level).mockImplementation(() => {});

describe("auth: signed out", () => {
  it("Gmail routes return 401 NOT_SIGNED_IN when auth reports signed out", async () => {
    const t = await setupGoogle();
    vi.spyOn(t.auth, "isSignedIn").mockReturnValue(false);
    const responses = [
      await t.post("/api/scan"),
      await t.get("/api/scan/latest"),
      await t.post("/api/unsubscribe", {
        senders: [SHOP_SENDER],
        cleanup: "leave",
      }),
      await t.post("/api/manual-done", { sender: LINK_ONLY_SENDER }),
    ];
    for (const r of responses) {
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ error: "NOT_SIGNED_IN" });
    }
    expect(await t.status()).toEqual({
      configured: true,
      signedIn: false,
      demo: false,
      hasScan: false,
    });
  });

  it("AUTH_EXPIRED during scan calls auth.markExpired", async () => {
    const t = await setupGoogle();
    t.signIn();
    const markExpired = vi.spyOn(t.auth, "markExpired");
    t.gmail.failNext = {
      method: "listMessageIds",
      error: new AuthExpiredError(),
    };
    const job = await pollJob(t, jobIdOf(await t.post("/api/scan")));
    expect(job.state).toBe("error");
    expect(job.error?.code).toBe("AUTH_EXPIRED");
    expect(markExpired).toHaveBeenCalledTimes(1);
    expect(await t.status()).toMatchObject({
      signedIn: false,
      authError: "expired",
    });
  });
});

describe("auth: login", () => {
  it("login redirects to the Google consent screen", async () => {
    const t = await setupGoogle();
    const r = await t.get(LOGIN);
    expect(r.status).toBe(302);
    const url = new URL(present(r.headers["location"], "redirect"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/gmail.modify",
    );
    expect(url.searchParams.get("state")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("there is no Google sign-in in demo mode", async () => {
    const t = await setup();
    for (const path of [LOGIN, CALLBACK]) {
      const r = await t.get(path);
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: "NOT_FOUND" });
    }
  });
});

describe("auth: a completed sign-in", () => {
  it("callback success redirects home and starts a fresh session: no cached email, no scan, no old jobs", async () => {
    const t = await setupGoogle();
    t.signIn();
    vi.spyOn(t.gmail, "getProfileEmail")
      .mockResolvedValueOnce("first@gmail.com")
      .mockResolvedValueOnce("second@gmail.com");
    const handle = vi.spyOn(t.auth, "handleCallback").mockResolvedValue();
    const scanJobId = jobIdOf(await t.post("/api/scan"));
    await pollJob(t, scanJobId);
    expect(await t.status()).toMatchObject({
      email: "first@gmail.com",
      hasScan: true,
    });

    const r = await t.get(CALLBACK);
    expect(r.status).toBe(302);
    expect(r.headers["location"]).toBe("/");
    expect(handle).toHaveBeenCalledWith("c1", "s1");
    // Possibly another Google account: the old account's rows must not be offered for unsubscribing.
    expect(await t.status()).toMatchObject({
      email: "second@gmail.com",
      hasScan: false,
    });
    expect((await t.get("/api/scan/latest")).status).toBe(404);
    const unsubscribe = await t.post("/api/unsubscribe", {
      senders: [SHOP_SENDER],
      cleanup: "trash",
    });
    expect(unsubscribe.body).toEqual({ error: "NO_SCAN" });
    expect((await t.get(`/api/jobs/${scanJobId}`)).status).toBe(404);
  });
});

describe("auth: Google sends the user back with ?error", () => {
  it("callback ?error=access_denied (Cancel on Google's screen) → 'Sign-in was cancelled' page", async () => {
    const t = await setupGoogle();
    const handle = vi.spyOn(t.auth, "handleCallback");
    const r = await t.get("/api/auth/callback?error=access_denied&state=s1");
    expect(r.status).toBe(400);
    expect(r.headers["content-type"]).toMatch(HTML);
    expect(r.text).toContain("Sign-in was cancelled.");
    expect(r.text).toContain(RETRY_LINK);
    expect(handle).not.toHaveBeenCalled();
  });

  it("callback with another ?error code → 'Sign-in failed' page naming the code, logged", async () => {
    const t = await setupGoogle();
    const warn = silence("warn");
    const r = await t.get(
      "/api/auth/callback?error=admin_policy_enforced&state=s1",
    );
    expect(r.status).toBe(400);
    expect(r.headers["content-type"]).toMatch(HTML);
    expect(r.text).toContain(
      `Sign-in failed: admin_policy_enforced ${RETRY_LINK}`,
    );
    expect(warn).toHaveBeenCalledWith(
      "Google sign-in failed: admin_policy_enforced",
    );
    warn.mockRestore();
  });

  it("callback ?error that isn't a Google error code is neither shown nor logged (no spoofed text, no log injection)", async () => {
    const t = await setupGoogle();
    const warn = silence("warn");
    for (const bad of [
      "<b>x</b>",
      "Your account is locked, call 555-0100",
      "a\nGoogle sign-in OK",
      "\u001b[2Kx",
    ]) {
      const r = await t.get(
        `/api/auth/callback?error=${encodeURIComponent(bad)}&state=s1`,
      );
      expect(r.status).toBe(400);
      expect(r.text).toContain("Sign-in failed: unknown error <a");
      expect(r.text).not.toContain("call 555");
      expect(r.text).not.toContain("<b>");
    }
    for (const call of warn.mock.calls)
      expect(call).toEqual(["Google sign-in failed: unknown error"]);
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });
});

describe("auth: a sign-in Google or the server rejects", () => {
  it("callback with bad state → 400 page", async () => {
    const t = await setupGoogle();
    const r = await t.get("/api/auth/callback?code=c1&state=bogus");
    expect(r.status).toBe(400);
    expect(r.headers["content-type"]).toMatch(HTML);
    expect(r.text).toBe(
      'Sign-in link expired or invalid. <a href="/">Try again</a>',
    );
  });

  it("callback without a code or state → the same 400 page", async () => {
    const t = await setupGoogle();
    const r = await t.get("/api/auth/callback");
    expect(r.status).toBe(400);
    expect(r.text).toContain("Sign-in link expired or invalid.");
  });

  it("a code exchange Google rejects (e.g. a wrong client secret) → 502 'Sign-in failed' page with the reason, logged without the code", async () => {
    const t = await setupGoogle();
    const warn = silence("warn");
    const error = silence("error");
    const rejection = Object.assign(new Error("invalid_client"), {
      status: 401,
      response: {
        status: 401,
        data: { error: "invalid_client", error_description: "Unauthorized" },
      },
    });
    vi.spyOn(t.auth.client, "getToken").mockRejectedValue(rejection);
    const login = await t.get(LOGIN);
    const consent = new URL(present(login.headers["location"], "redirect"));
    const state = present(consent.searchParams.get("state"), "OAuth state");

    const r = await t.get(
      `/api/auth/callback?code=secret-code-123&state=${state}`,
    );
    expect(r.status).toBe(502);
    expect(r.headers["content-type"]).toMatch(HTML);
    expect(r.text).toContain(
      `Sign-in failed: invalid_client (Unauthorized) ${RETRY_LINK}`,
    );
    expect(r.text).toContain(RETRY_LINK);
    expect(r.text).not.toContain("secret-code-123");
    expect(warn).toHaveBeenCalledWith(
      "Google sign-in failed: invalid_client (Unauthorized)",
    );
    expect(
      JSON.stringify([...warn.mock.calls, ...error.mock.calls]),
    ).not.toContain("secret-code-123");
    expect((await t.status()).signedIn).toBe(false);
    warn.mockRestore();
    error.mockRestore();
  });
});

describe("auth: failures inside handleCallback", () => {
  it("other callback failures (e.g. tokens.json can't be written) → 500 'Sign-in failed' page, escaped, and the session is kept", async () => {
    const t = await setupGoogle();
    t.signIn();
    await scan(t);
    const warn = silence("warn");
    vi.spyOn(t.auth, "handleCallback").mockRejectedValue(
      new Error("EACCES <tokens.json>"),
    );
    const r = await t.get(CALLBACK);
    expect(r.status).toBe(500);
    expect(r.headers["content-type"]).toMatch(HTML);
    expect(r.text).toContain(
      `Sign-in failed: EACCES &lt;tokens.json&gt; ${RETRY_LINK}`,
    );
    expect(warn).toHaveBeenCalledWith(
      "Google sign-in failed: EACCES <tokens.json>",
    );
    expect((await t.status()).hasScan).toBe(true);
    warn.mockRestore();
  });

  it("TokenExchangeError from handleCallback maps to 502", async () => {
    const t = await setupGoogle();
    const warn = silence("warn");
    vi.spyOn(t.auth, "handleCallback").mockRejectedValue(
      new TokenExchangeError("fetch failed"),
    );
    const r = await t.get(CALLBACK);
    expect(r.status).toBe(502);
    expect(r.text).toContain(`Sign-in failed: fetch failed ${RETRY_LINK}`);
    warn.mockRestore();
  });
});

describe("auth: logout", () => {
  it("logout signs out, clears the scan and the jobs", async () => {
    const t = await setupGoogle();
    t.signIn();
    const logout = t.stubLogout();
    const scanJobId = jobIdOf(await t.post("/api/scan"));
    await pollJob(t, scanJobId);

    const r = await t.post("/api/auth/logout");
    expect(r.body).toEqual({ ok: true });
    expect(logout).toHaveBeenCalledTimes(1);
    expect(await t.status()).toEqual({
      configured: true,
      signedIn: false,
      demo: false,
      hasScan: false,
    });
    expect((await t.get(`/api/jobs/${scanJobId}`)).status).toBe(404);
  });
});
