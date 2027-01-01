import http from "node:http";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { createApp } from "./app";
import { storePaths, type AppConfig } from "./config";
import { JobRegistry } from "./jobs";
import { createModeDeps } from "./modeDeps";
import { HistoryStore } from "./store/history";
import { TokenStore } from "./store/tokens";
import { mountBuiltUi, mountDevUi } from "./ui";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** What keeps the process alive; both must be closed to stop it. */
interface RunningApp {
  server: http.Server;
  /** Only without `--prod`. */
  vite?: ViteDevServer;
}

/**
 * Opens the stores, builds the app for this mode and starts listening. Exits the process with a hint when
 * the UI isn't built or the port is taken.
 *
 * @param config - Decides the mode, the port and where the data lives.
 * @param root - The repository root, which holds the UI's sources and its build.
 * @returns The server, which may not be listening yet.
 */
export async function startServer(
  config: AppConfig,
  root: string = REPO_ROOT,
): Promise<RunningApp> {
  const paths = storePaths(config); // Demo mode: <dataDir>/demo, apart from the real history
  const history = await HistoryStore.open(paths.history);
  const app = createApp({
    config,
    history,
    jobs: new JobRegistry(),
    now: Date.now,
    ...(await createModeDeps(config, new TokenStore(paths.tokens))),
  });
  const running: RunningApp = { server: http.createServer(app) };
  const { server } = running;
  if (config.prod) mountBuiltUi(app, root);
  else
    running.vite = await mountDevUi(app, server, {
      root,
      dataDir: config.dataDir,
    });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EADDRINUSE") throw err;
    console.error(
      `Port ${String(config.port)} is in use. Try PORT=${String(config.port + 1)} npm run dev (and update the OAuth redirect URI).`,
    );
    process.exit(1);
  });
  server.listen(config.port, config.host, () => {
    console.log(
      `Gmail Bulk Unsubscribe running at http://127.0.0.1:${String(config.port)}${config.demo ? " (demo mode)" : ""}`,
    );
  });
  return running;
}
