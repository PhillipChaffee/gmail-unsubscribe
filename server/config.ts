import { join, resolve } from "node:path";

export interface AppConfig {
  port: number;
  host: "127.0.0.1";
  clientId: string | undefined;
  clientSecret: string | undefined;
  demo: boolean;
  prod: boolean;
  dataDir: string;
  redirectUri: string;
  configured: boolean;
}

const DEFAULT_PORT = 3000;
/** Node puts its own binary and the script path ahead of the flags. */
const FIRST_CLI_ARG = 2;

/**
 * Reads the settings once at startup. Bad or missing values fall back to defaults instead of failing.
 *
 * @param env - Source of PORT, DATA_DIR, FAKE_GMAIL and the Google client credentials.
 * @param argv - Command-line flags: `--demo` and `--prod`.
 * @param cwd - Directory a relative DATA_DIR resolves against.
 * @returns Settings with every path absolute.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv.slice(FIRST_CLI_ARG),
  cwd: string = process.cwd(),
): AppConfig {
  const port = Number(env["PORT"]) || DEFAULT_PORT;
  const demo = env["FAKE_GMAIL"] === "1" || argv.includes("--demo");
  const clientId = env["GOOGLE_CLIENT_ID"] || undefined;
  const clientSecret = env["GOOGLE_CLIENT_SECRET"] || undefined;
  return {
    port,
    host: "127.0.0.1",
    clientId,
    clientSecret,
    demo,
    prod: argv.includes("--prod"),
    // `||`, not `??`: an empty DATA_DIR= would otherwise put tokens.json in the (not git-ignored) working directory.
    dataDir: resolve(cwd, env["DATA_DIR"] || ".data"),
    redirectUri: `http://127.0.0.1:${String(port)}/api/auth/callback`,
    configured: demo || (!!clientId && !!clientSecret),
  };
}

/**
 * Where the stores live. Demo mode gets its own subdirectory, so the fake mailbox never writes into
 * the real history.json and POST /__fake/reset can't wipe it.
 *
 * @param config - Only the data directory and the demo flag matter.
 * @returns Absolute file paths; nothing is created yet.
 */
export function storePaths(config: Pick<AppConfig, "dataDir" | "demo">): {
  history: string;
  tokens: string;
} {
  const dir = config.demo ? join(config.dataDir, "demo") : config.dataDir;
  return {
    history: join(dir, "history.json"),
    tokens: join(dir, "tokens.json"),
  };
}
