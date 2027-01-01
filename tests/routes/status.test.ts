import { describe, expect, it, vi } from "vitest";
import { AuthExpiredError } from "../../server/gmail/types";
import type { StatusResponse } from "../../shared/types";
import { setup, setupGoogle } from "../support/app";

describe("status", () => {
  it("GET /api/status → configured, signedIn, demo email, hasScan false", async () => {
    const t = await setup();
    const r = await t.get("/api/status");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      configured: true,
      signedIn: true,
      demo: true,
      email: "demo@example.com",
      hasScan: false,
    } satisfies StatusResponse);
  });

  it("without OAuth config: configured false, signed out, Gmail routes 401", async () => {
    const t = await setup({ mode: "unconfigured" });
    expect(await t.status()).toEqual({
      configured: false,
      signedIn: false,
      demo: false,
      hasScan: false,
    });
    expect((await t.post("/api/scan")).status).toBe(401);
  });
});

describe("status: the Gmail profile email", () => {
  it("reports the Gmail profile email when signed in with Google, fetching it once", async () => {
    const t = await setupGoogle();
    t.signIn();
    const profile = vi
      .spyOn(t.gmail, "getProfileEmail")
      .mockResolvedValue("me@gmail.com");
    expect(await t.status()).toEqual({
      configured: true,
      signedIn: true,
      demo: false,
      email: "me@gmail.com",
      hasScan: false,
    });
    await t.status();
    expect(profile).toHaveBeenCalledTimes(1);
  });

  it("AuthExpiredError from the profile lookup marks the sign-in expired", async () => {
    const t = await setupGoogle();
    t.signIn();
    const markExpired = vi.spyOn(t.auth, "markExpired");
    t.gmail.failNext = {
      method: "getProfileEmail",
      error: new AuthExpiredError(),
    };
    expect(await t.status()).toEqual({
      configured: true,
      signedIn: false,
      demo: false,
      authError: "expired",
      hasScan: false,
    });
    expect(markExpired).toHaveBeenCalledTimes(1);
  });

  it("other profile lookup errors leave the email out instead of failing", async () => {
    const t = await setupGoogle();
    t.signIn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    t.gmail.failNext = {
      method: "getProfileEmail",
      error: new Error("network down"),
    };
    const r = await t.get("/api/status");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      configured: true,
      signedIn: true,
      demo: false,
      hasScan: false,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
