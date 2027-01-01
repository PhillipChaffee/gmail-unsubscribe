import http from "node:http";
import { describe, expect, it } from "vitest";
import { loadConfig, storePaths } from "../server/config";
import { SCAN_QUERY } from "../server/constants";
import { createModeDeps } from "../server/modeDeps";
import { TokenStore } from "../server/store/tokens";
import { listen, tempTree } from "./support/server";

const CREDENTIALS = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };

/**
 * Builds the deps over a data dir that holds a saved sign-in.
 *
 * @param env - The settings under test, besides the data dir.
 * @returns What createModeDeps picked for them.
 */
async function modeDeps(env: NodeJS.ProcessEnv) {
  const dataDir = await tempTree({ "tokens.json": '{"refresh_token":"r1"}' });
  const config = loadConfig({ ...env, DATA_DIR: dataDir }, [], dataDir);
  return createModeDeps(config, new TokenStore(storePaths(config).tokens));
}

describe("createModeDeps in demo mode", () => {
  it("serves the demo mailbox without Google auth, even when credentials are set", async () => {
    const deps = await modeDeps({ ...CREDENTIALS, FAKE_GMAIL: "1" });
    expect(deps.auth).toBeUndefined();
    expect(await deps.gmail.getProfileEmail()).toBe("demo@example.com");
  });

  it("demoReset brings back mail that was trashed", async () => {
    const { gmail, demoReset } = await modeDeps({ FAKE_GMAIL: "1" });
    const before = await gmail.listMessageIds(SCAN_QUERY);
    await gmail.trash(before);
    expect(await gmail.listMessageIds(SCAN_QUERY)).toEqual([]);
    await demoReset?.();
    expect(await gmail.listMessageIds(SCAN_QUERY)).toHaveLength(before.length);
  });
});

describe("createModeDeps outside demo mode", () => {
  it("with OAuth configured, picks up the saved sign-in and has no demo reset", async () => {
    const deps = await modeDeps(CREDENTIALS);
    expect(deps.auth?.isSignedIn()).toBe(true);
    expect(deps.auth?.createAuthUrl()).toContain("client_id=id");
    expect(deps.demoReset).toBeUndefined();
  });

  it("without OAuth, has no auth and every mailbox call says what to set", async () => {
    const { auth, gmail } = await modeDeps({ GOOGLE_CLIENT_ID: "id" });
    expect(auth).toBeUndefined();
    for (const call of [
      gmail.getProfileEmail(),
      gmail.listMessageIds(SCAN_QUERY),
      gmail.trash(["m1"]),
    ])
      await expect(call).rejects.toThrow(
        "Google OAuth is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
      );
  });

  it("applies the real one-click policy and POST, with no allowance for local addresses", async () => {
    const { checkUrl, postOneClick } = await modeDeps({});
    expect(await checkUrl("https://127.0.0.1:3000/__fake/unsub/ok/x")).toEqual({
      ok: false,
      reason: "private address",
    });
    const sender = http.createServer((req, res) => {
      res.writeHead(req.method === "POST" ? 202 : 405).end();
    });
    const port = await listen(sender);
    expect(await postOneClick(`http://127.0.0.1:${String(port)}/u`)).toEqual({
      ok: true,
      detail: "HTTP 202",
    });
  });
});
