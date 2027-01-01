import { spawn } from "node:child_process";
import { cp, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { freePort, tempTree } from "./support/server";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const TSX = createRequire(import.meta.url).resolve("tsx");
const STARTUP_MS = 30_000;

/**
 * Copies the server into a throwaway repository. Run from the real one, its Vite would rewrite
 * node_modules/.vite under a dev server that is using it, and that server's pages would stop loading.
 *
 * @param files - Extra files by relative path, such as a .env.
 * @returns The copy's root.
 */
async function copyOfRepo(files: Record<string, string> = {}): Promise<string> {
  const root = await tempTree({
    "package.json": '{ "type": "module" }',
    "vite.config.ts": 'export default { cacheDir: "../.vite" };',
    "web/index.html": "<!doctype html><title>dev</title>",
    ...files,
  });
  for (const dir of ["server", "shared"])
    await cp(join(REPO, dir), join(root, dir), { recursive: true });
  await symlink(join(REPO, "node_modules"), join(root, "node_modules"));
  return root;
}

/**
 * Runs the entry point in its own process.
 *
 * @param cwd - A copyOfRepo; it also holds the .env and gets the .data.
 * @param args - Command-line flags.
 * @param env - Everything the process sees besides PATH.
 * @returns Its startup line, or nothing if it stopped without one. The process is killed when the test ends.
 */
async function startupLine(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const child = spawn(
    process.execPath,
    ["--import", TSX, "server/index.ts", ...args],
    {
      cwd,
      env: { PATH: process.env["PATH"], ...env },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  onTestFinished(() => {
    child.kill();
  });
  // Vite may print lines of its own first.
  for await (const line of createInterface(child.stdout))
    if (line.includes("running at")) return line;
  return undefined;
}

describe("server/index.ts", () => {
  it(
    "starts with the settings from .env in the working directory; real variables win",
    async () => {
      const port = await freePort();
      const cwd = await copyOfRepo({ ".env": "PORT=1\nFAKE_GMAIL=1\n" });
      const line = await startupLine(cwd, [], { PORT: String(port) });
      const origin = `http://127.0.0.1:${String(port)}`;
      expect(line).toBe(
        `Gmail Bulk Unsubscribe running at ${origin} (demo mode)`,
      );
      const status = await fetch(`${origin}/api/status`);
      expect(await status.json()).toMatchObject({ demo: true });
    },
    STARTUP_MS,
  );

  it(
    "starts without a .env",
    async () => {
      const port = await freePort();
      const line = await startupLine(await copyOfRepo(), ["--demo"], {
        PORT: String(port),
      });
      expect(line).toContain(`:${String(port)} (demo mode)`);
    },
    STARTUP_MS,
  );
});
