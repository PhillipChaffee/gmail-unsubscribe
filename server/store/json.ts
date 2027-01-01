import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Reads JSON; missing file gives fallback. Unparseable file is renamed aside and fallback returned.
 *
 * @param path - Any read error other than ENOENT is thrown.
 * @param fallback - Returned as is, not written to disk.
 * @returns The parsed content, unchecked: the caller must validate the shape it relies on.
 */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const aside = `${path}.corrupt-${String(Date.now())}.json`;
    await rename(path, aside);
    console.warn(`Corrupt JSON in ${path}; moved to ${aside}`);
    return fallback;
  }
}

const JSON_INDENT = 2;

/**
 * Writes to a temp file then renames, so a crash never leaves half-written JSON.
 *
 * @param path - Missing parent directories are created.
 * @param data - Anything JSON.stringify accepts.
 * @param opts - File creation options.
 * @param opts.mode - Permission bits, e.g. 0o600 for secrets; the process default when absent.
 */
export async function writeJsonAtomic(
  path: string,
  data: unknown,
  opts: { mode?: number } = {},
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, JSON_INDENT), {
    mode: opts.mode,
  });
  await rename(tmp, path);
}
