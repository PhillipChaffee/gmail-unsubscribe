import { access } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { loadConfig } from "../server/config";
import { startServer } from "../server/start";
import { catchExit, freePort, listen, tempTree } from "./support/server";

const ROOT_FILES = {
  "dist/index.html": "<!doctype html><title>built</title>",
  "vite.config.ts": "export default {};",
  "web/index.html": "<!doctype html><title>dev</title>",
};

/**
 * Starts the server on throwaway directories and stops it when the test ends.
 *
 * @param port - Where to listen.
 * @param argv - Command-line flags.
 * @returns The running server, its data dir, and a spy on the startup message.
 */
async function start(port: number, argv: string[]) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const root = await tempTree(ROOT_FILES);
  const dataDir = join(root, "data");
  const config = loadConfig(
    { PORT: String(port), DATA_DIR: dataDir },
    argv,
    root,
  );
  const { server, vite } = await startServer(config, root);
  onTestFinished(async () => {
    log.mockRestore();
    await vite?.close();
    server.close();
  });
  return { server, dataDir, log, origin: `http://127.0.0.1:${String(port)}` };
}

describe("startServer", () => {
  it("--prod serves the built UI after the API", async () => {
    const t = await start(await freePort(), ["--prod"]);
    await vi.waitFor(() => {
      expect(t.log).toHaveBeenCalledWith(
        `Gmail Bulk Unsubscribe running at ${t.origin}`,
      );
    });
    const page = await fetch(t.origin);
    expect(await page.text()).toContain("<title>built</title>");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect((await fetch(`${t.origin}/api/nope`)).status).toBe(404);
    const status = await fetch(`${t.origin}/api/status`);
    expect(await status.json()).toMatchObject({ configured: false });
  });

  it("without --prod serves the UI through Vite; demo data stays in its own folder", async () => {
    const t = await start(await freePort(), ["--demo"]);
    await vi.waitFor(() => {
      expect(t.log).toHaveBeenCalledWith(
        `Gmail Bulk Unsubscribe running at ${t.origin} (demo mode)`,
      );
    });
    const page = await (await fetch(t.origin)).text();
    expect(page).toContain("<title>dev</title>");
    expect(page).toContain("/@vite/client");

    const reset = await fetch(`${t.origin}/__fake/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    await access(join(t.dataDir, "demo", "history.json"));
    await expect(access(join(t.dataDir, "history.json"))).rejects.toThrow(
      "ENOENT",
    );
  });
});

describe("startServer when it can't listen", () => {
  it("port in use → suggests the next one and exits with 1", async () => {
    const { exit, error } = catchExit();
    const port = await listen(http.createServer());
    await start(port, ["--prod"]);
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });
    expect(error).toHaveBeenCalledWith(
      `Port ${String(port)} is in use. Try PORT=${String(port + 1)} npm run dev (and update the OAuth redirect URI).`,
    );
  });

  it("any other server error is not swallowed", async () => {
    const { server } = await start(await freePort(), ["--prod"]);
    await vi.waitFor(() => {
      expect(server.listening).toBe(true);
    });
    const failure = new Error("EMFILE");
    expect(() => server.emit("error", failure)).toThrow(failure);
  });
});
