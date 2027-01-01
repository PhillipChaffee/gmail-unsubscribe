import { existsSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import express from "express";
import type { Express } from "express";
import type { ViteDevServer } from "vite";

/** Vite's own server.fs.deny defaults, which a custom deny list replaces. */
const VITE_DEFAULT_FS_DENY = [
  ".env",
  ".env.*",
  "*.{crt,pem,key,p12,pfx,cer,der}",
  ".npmrc",
  ".yarnrc.yml",
  "**/.git/**",
];

/**
 * Serves the built UI. Exits the process when there is no build, because the app would have no pages.
 *
 * @param app - Gets the UI last, so the API and its guards come first.
 * @param root - The repository root, which holds `dist`.
 */
export function mountBuiltUi(app: Express, root: string): void {
  const dist = join(root, "dist");
  const indexHtml = join(dist, "index.html");
  if (!existsSync(indexHtml)) {
    console.error("Run npm run build first");
    process.exit(1);
  }
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") res.sendFile(indexHtml);
    else next();
  });
}

/**
 * Serves the UI from its sources through Vite, with hot reload.
 *
 * @param app - Gets the UI last, so the API and its guards come first.
 * @param server - Carries the hot-reload WebSocket.
 * @param paths - What Vite may and may not read.
 * @param paths.root - The repository root.
 * @param paths.dataDir - Holds tokens.json, so it is never served, wherever it is.
 * @returns The running Vite server, which outlives `server` unless it is closed too.
 */
export async function mountDevUi(
  app: Express,
  server: Server,
  paths: { root: string; dataDir: string },
): Promise<ViteDevServer> {
  const { root, dataDir } = paths;
  const { createServer } = await import("vite");
  const vite = await createServer({
    configFile: join(root, "vite.config.ts"),
    root: join(root, "web"),
    server: {
      middlewareMode: true,
      hmr: { server },
      // Vite's defaults would serve the whole repo through /@fs/ (the data dir with tokens.json included)
      // with CORS for any localhost origin, so another local page could read the tokens (§9). Serve only
      // the UI's own sources, and send no CORS headers.
      cors: false,
      fs: {
        strict: true,
        allow: [
          join(root, "web"),
          join(root, "shared"),
          join(root, "node_modules"),
        ],
        deny: [
          ...VITE_DEFAULT_FS_DENY,
          `${dataDir.replaceAll("\\", "/")}/**`,
          "**/.data/**",
          "**/.data-*/**",
        ],
      },
    },
    appType: "spa",
  });
  app.use(vite.middlewares);
  return vite;
}
