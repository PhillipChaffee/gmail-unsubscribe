import http from "node:http";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it, onTestFinished } from "vitest";
import { mountBuiltUi, mountDevUi } from "../server/ui";
import { catchExit, listen, tempTree } from "./support/server";

const INDEX = "<!doctype html><title>built</title>";
/** No such file in the build. */
const CLIENT_ROUTE = "/some/page";

describe("mountBuiltUi", () => {
  it("serves the build, with index.html for every page the client routes", async () => {
    const root = await tempTree({
      "dist/index.html": INDEX,
      "dist/assets/app.js": "export const built = true;",
    });
    const app = express();
    mountBuiltUi(app, root);

    for (const path of ["/", CLIENT_ROUTE]) {
      const page = await request(app).get(path);
      expect(page.status).toBe(200);
      expect(page.text).toBe(INDEX);
    }
    const asset = await request(app).get("/assets/app.js");
    expect(asset.headers["content-type"]).toMatch(/javascript/);
    expect((await request(app).head(CLIENT_ROUTE)).status).toBe(200);
    expect((await request(app).post(CLIENT_ROUTE)).status).toBe(404);
  });

  it("without a build, says how to make one and exits with 1", async () => {
    const { exit, error } = catchExit();
    mountBuiltUi(express(), await tempTree());
    expect(error).toHaveBeenCalledWith("Run npm run build first");
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe("mountDevUi", () => {
  it("serves only the UI's own sources: no data dir, no secrets, no rest of the repo, and no CORS", async () => {
    const root = await tempTree({
      "vite.config.ts": "export default {};",
      "web/index.html": "<!doctype html><title>dev</title>",
      "web/main.ts": "export const fromSource: boolean = true;",
      "web/.env": "SECRET=env",
      "web/private/tokens.json": '"data dir"',
      "web/.data-e2e/tokens.json": '"another data dir"',
      "shared/types.ts": "export const shared = true;",
      "server/secret.ts": "export const secret = true;",
    });
    const app = express();
    const server = http.createServer(app);
    const dataDir = join(root, "web", "private");
    const vite = await mountDevUi(app, server, { root, dataDir });
    onTestFinished(() => vite.close());
    const origin = `http://127.0.0.1:${String(await listen(server))}`;
    const get = (path: string) =>
      fetch(origin + path, { headers: { Origin: "http://localhost:5555" } });

    const page = await get("/");
    expect(page.headers.get("access-control-allow-origin")).toBeNull();
    expect(await page.text()).toContain("<title>dev</title>");
    expect(await (await get("/main.ts")).text()).toContain("fromSource = true");
    expect((await get(`/@fs${root}/shared/types.ts`)).status).toBe(200);
    for (const hidden of [
      "web/private/tokens.json",
      "web/.data-e2e/tokens.json",
      "web/.env",
      "server/secret.ts",
      "vite.config.ts",
    ])
      expect((await get(`/@fs${root}/${hidden}`)).status, hidden).toBe(403);
  });
});
