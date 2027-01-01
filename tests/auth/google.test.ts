import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OAuth2Client } from "google-auth-library";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import {
  GoogleAuth,
  InvalidStateError,
  TokenExchangeError,
} from "../../server/auth/google";
import { GMAIL_SCOPE, OAUTH_STATE_TTL_MS } from "../../server/constants";
import { TokenStore } from "../../server/store/tokens";

const REDIRECT = "http://127.0.0.1:3000/api/auth/callback";
let tokens: TokenStore;
let client: OAuth2Client;
let now: number;
let auth: GoogleAuth;
let getToken: MockInstance<OAuth2Client["getToken"]>;

/**
 * Reads the state that Google would send back to the callback.
 *
 * @param url - From createAuthUrl.
 * @returns Empty when the URL has none, which no callback accepts.
 */
function stateOf(url: string): string {
  return new URL(url).searchParams.get("state") ?? "";
}

beforeEach(async () => {
  tokens = new TokenStore(
    join(await mkdtemp(join(tmpdir(), "auth-test-")), "tokens.json"),
  );
  client = new OAuth2Client({
    clientId: "id",
    clientSecret: "secret",
    redirectUri: REDIRECT,
  });
  now = 1_000_000;
  getToken = vi.spyOn(client, "getToken").mockResolvedValue({
    tokens: { access_token: "a1", refresh_token: "r1" },
    res: null,
  } as never);
  // Never reach Google from a test: logout revokes through revokeToken.
  vi.spyOn(client, "revokeToken").mockResolvedValue({} as never);
  auth = new GoogleAuth({
    clientId: "id",
    clientSecret: "secret",
    redirectUri: REDIRECT,
    tokens,
    now: () => now,
    oauthClient: client,
  });
});

describe("GoogleAuth: sign-in", () => {
  it("createAuthUrl includes gmail.modify scope, access_type=offline, prompt=consent, redirect_uri, and a 64-hex state", () => {
    const p = new URL(auth.createAuthUrl()).searchParams;
    expect(p.get("scope")).toBe(GMAIL_SCOPE);
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("prompt")).toBe("consent");
    expect(p.get("redirect_uri")).toBe(REDIRECT);
    expect(p.get("state")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("handleCallback with valid state stores tokens and isSignedIn() becomes true", async () => {
    expect(auth.isSignedIn()).toBe(false);
    await auth.handleCallback("code1", stateOf(auth.createAuthUrl()));
    expect(getToken).toHaveBeenCalledWith("code1");
    expect(auth.isSignedIn()).toBe(true);
    expect(await tokens.load()).toMatchObject({
      access_token: "a1",
      refresh_token: "r1",
    });
  });

  it("handleCallback clears authError", async () => {
    await auth.markExpired();
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    expect(auth.authError).toBeUndefined();
  });

  it("a token file that can't be written fails the callback and leaves the client signed out", async () => {
    vi.spyOn(tokens, "save").mockRejectedValueOnce(new Error("EACCES"));
    await expect(
      auth.handleCallback("c", stateOf(auth.createAuthUrl())),
    ).rejects.toThrow("EACCES");
    expect(auth.isSignedIn()).toBe(false);
  });
});

describe("GoogleAuth: failed code exchange", () => {
  it("a failed code exchange becomes TokenExchangeError with Google's error as the reason, and signs nobody in", async () => {
    const rejected = Object.assign(new Error("invalid_client"), {
      status: 401,
      response: {
        status: 401,
        data: { error: "invalid_client", error_description: "Unauthorized" },
      },
    });
    getToken.mockRejectedValueOnce(rejected);
    const err = await auth
      .handleCallback("secret-code", stateOf(auth.createAuthUrl()))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TokenExchangeError);
    expect((err as TokenExchangeError).reason).toBe(
      "invalid_client (Unauthorized)",
    );
    expect((err as Error).message).not.toContain("secret-code");
    expect(auth.isSignedIn()).toBe(false);
    expect(await tokens.load()).toBeNull();
  });

  it("an exchange failure without an OAuth error body uses the message, cut to 200 characters", async () => {
    getToken.mockRejectedValueOnce(
      new Error("getaddrinfo ENOTFOUND oauth2.googleapis.com"),
    );
    await expect(
      auth.handleCallback("c", stateOf(auth.createAuthUrl())),
    ).rejects.toMatchObject({
      reason: "getaddrinfo ENOTFOUND oauth2.googleapis.com",
    });
    getToken.mockRejectedValueOnce(new Error("x".repeat(500)));
    const err = (await auth
      .handleCallback("c", stateOf(auth.createAuthUrl()))
      .catch((e: unknown) => e)) as TokenExchangeError;
    expect(err.reason).toBe(`${"x".repeat(200)}…`);
  });
});

describe("GoogleAuth: OAuth state", () => {
  it("state is single-use", async () => {
    const state = stateOf(auth.createAuthUrl());
    await auth.handleCallback("c", state);
    await expect(auth.handleCallback("c", state)).rejects.toBeInstanceOf(
      InvalidStateError,
    );
  });

  it("unknown or missing state → InvalidStateError", async () => {
    await expect(auth.handleCallback("c", "nope")).rejects.toBeInstanceOf(
      InvalidStateError,
    );
    await expect(auth.handleCallback("c", undefined)).rejects.toBeInstanceOf(
      InvalidStateError,
    );
    expect(getToken).not.toHaveBeenCalled();
  });

  it("expired state (now + 10min + 1ms) → InvalidStateError", async () => {
    const state = stateOf(auth.createAuthUrl());
    now += OAUTH_STATE_TTL_MS + 1;
    await expect(auth.handleCallback("c", state)).rejects.toBeInstanceOf(
      InvalidStateError,
    );
  });

  it("state exactly at TTL is still valid", async () => {
    const state = stateOf(auth.createAuthUrl());
    now += OAUTH_STATE_TTL_MS;
    await expect(auth.handleCallback("c", state)).resolves.toBeUndefined();
  });

  it("missing code → InvalidStateError", async () => {
    await expect(
      auth.handleCallback(undefined, stateOf(auth.createAuthUrl())),
    ).rejects.toBeInstanceOf(InvalidStateError);
  });
});

describe("GoogleAuth: stored tokens", () => {
  it("init loads persisted tokens (isSignedIn true after restart)", async () => {
    await tokens.save({ access_token: "a", refresh_token: "r" });
    const restarted = new GoogleAuth({
      clientId: "id",
      clientSecret: "s",
      redirectUri: REDIRECT,
      tokens,
    });
    expect(restarted.isSignedIn()).toBe(false);
    await restarted.init();
    expect(restarted.isSignedIn()).toBe(true);
  });

  it('"tokens" event without refresh_token persists access_token and keeps refresh_token', async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    await auth.init();
    client.emit("tokens", { access_token: "a2", expiry_date: 123 });
    await vi.waitFor(async () => {
      expect(await tokens.load()).toMatchObject({
        access_token: "a2",
        refresh_token: "r1",
      });
    });
    expect(auth.isSignedIn()).toBe(true);
  });

  it("a token refresh that finishes after logout or expiry doesn't write tokens.json again", async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    await auth.init();
    await auth.logout();
    const save = vi.spyOn(tokens, "save");
    client.emit("tokens", { access_token: "late", expiry_date: 1 });
    await auth.handleCallback("c2", stateOf(auth.createAuthUrl()));
    await auth.markExpired();
    client.emit("tokens", { access_token: "later", expiry_date: 2 });
    expect(save).toHaveBeenCalledTimes(1); // Only the second sign-in's own save
    expect(await tokens.load()).toBeNull();
  });
});

describe("GoogleAuth: expiry and sign-out", () => {
  it('markExpired clears tokens and sets authError "expired"', async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    await auth.markExpired();
    expect(await tokens.load()).toBeNull();
    expect(auth.isSignedIn()).toBe(false);
    expect(auth.authError).toBe("expired");
  });

  it("logout revokes the refresh token and clears tokens", async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    const revoke = vi
      .spyOn(client, "revokeToken")
      .mockResolvedValue({} as never);
    await auth.logout();
    expect(revoke).toHaveBeenCalledWith("r1");
    expect(await tokens.load()).toBeNull();
  });

  it("logout falls back to revoking the access token when there is no refresh token", async () => {
    client.setCredentials({ access_token: "a-only" });
    const revoke = vi
      .spyOn(client, "revokeToken")
      .mockResolvedValue({} as never);
    await auth.logout();
    expect(revoke).toHaveBeenCalledWith("a-only");
  });

  it("logout swallows revoke errors and clears tokens", async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    const revoke = vi
      .spyOn(client, "revokeToken")
      .mockRejectedValue(new Error("network"));
    await expect(auth.logout()).resolves.toBeUndefined();
    expect(revoke).toHaveBeenCalled();
    expect(await tokens.load()).toBeNull();
    expect(auth.isSignedIn()).toBe(false);
    expect(auth.authError).toBeUndefined();
  });
});

describe("GoogleAuth: edge cases", () => {
  it("an OAuth error without a description is the reason on its own, and a thrown non-Error is shown as text", async () => {
    getToken.mockRejectedValueOnce({
      response: { data: { error: "invalid_grant" } },
    });
    await expect(
      auth.handleCallback("c", stateOf(auth.createAuthUrl())),
    ).rejects.toMatchObject({ reason: "invalid_grant" });
    getToken.mockRejectedValueOnce("socket closed");
    await expect(
      auth.handleCallback("c", stateOf(auth.createAuthUrl())),
    ).rejects.toMatchObject({ reason: "socket closed" });
  });

  it("starting another sign-in keeps the pending ones that have not expired", async () => {
    const expired = stateOf(auth.createAuthUrl());
    now += OAUTH_STATE_TTL_MS;
    const live = stateOf(auth.createAuthUrl());
    now += 1;
    const newest = stateOf(auth.createAuthUrl());
    await expect(auth.handleCallback("c", expired)).rejects.toBeInstanceOf(
      InvalidStateError,
    );
    await expect(auth.handleCallback("c", live)).resolves.toBeUndefined();
    await expect(auth.handleCallback("c", newest)).resolves.toBeUndefined();
  });

  it("calling init twice saves a refreshed token once", async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    await auth.init();
    await auth.init();
    const save = vi.spyOn(tokens, "save");
    client.emit("tokens", { access_token: "a2" });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a refreshed token that can't be saved is logged, and the user stays signed in", async () => {
    await auth.handleCallback("c", stateOf(auth.createAuthUrl()));
    await auth.init();
    const denied = new Error("EACCES");
    vi.spyOn(tokens, "save").mockRejectedValueOnce(denied);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    client.emit("tokens", { access_token: "a2" });
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        "Failed to persist refreshed tokens:",
        denied,
      );
    });
    warn.mockRestore();
    expect(auth.isSignedIn()).toBe(true);
  });

  it("logout without tokens asks Google for nothing", async () => {
    const revoke = vi.spyOn(client, "revokeToken");
    await auth.logout();
    expect(revoke).not.toHaveBeenCalled();
  });
});
