import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished, vi } from "vitest";

/**
 * Lays out a throwaway directory, standing in for the repository or a data dir.
 *
 * @param files - Contents by relative path; folders are created as needed.
 * @returns The directory's absolute path.
 */
export async function tempTree(
  files: Record<string, string> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "server-test-"));
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}

/**
 * Listens on a port the system picks, until the test ends.
 *
 * @param server - Not listening yet.
 * @returns The port.
 */
export async function listen(server: http.Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

/**
 * Finds a port for code that has to be told one.
 *
 * @returns A port that was free a moment ago.
 */
export async function freePort(): Promise<number> {
  const probe = http.createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/**
 * Keeps a fatal startup error from ending the test run. Unlike the real one, this exit returns.
 *
 * @returns Spies on the exit code and on what was printed.
 */
export function catchExit() {
  const exit = vi
    .spyOn(process, "exit")
    .mockImplementation(vi.fn<() => never>());
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => {
    exit.mockRestore();
    error.mockRestore();
  });
  return { exit, error };
}
