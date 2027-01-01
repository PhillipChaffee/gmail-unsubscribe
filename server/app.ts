import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import type { AppDeps } from "./appDeps";
import { fakeEndpointsRouter } from "./demo";
import { HTTP_STATUS } from "./httpStatus";
import { addAuthRoutes } from "./routes/auth";
import { addJobRoute } from "./routes/jobs";
import { addScanRoutes } from "./routes/scan";
import { addStatusRoute } from "./routes/status";
import { addManualDoneRoute, addUnsubscribeRoute } from "./routes/unsubscribe";
import { csrfGuard, hostGuard, noFraming, originGuard } from "./security";
import { Sessions } from "./session";

/**
 * Mounts the demo's stand-in endpoints and the reset that tests start from.
 *
 * @param app - Must not have the JSON requirement in front yet.
 * @param deps - Supplies the history to clear and the mailbox reseed.
 * @param sessions - Ended by a reset.
 */
function addDemoEndpoints(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { config, history, demoReset } = deps;
  app.use("/__fake", fakeEndpointsRouter());
  // No JSON requirement (test harnesses post it bare), but a cross-site page still can't trigger it.
  app.post("/__fake/reset", originGuard(config.port), async (_req, res) => {
    // End the session first, so a running job can't write to the history cleared below.
    sessions.end();
    await demoReset?.();
    await history.clear();
    res.json({ ok: true });
  });
}

const isClientError = (status: unknown): status is number =>
  typeof status === "number" &&
  status >= HTTP_STATUS.BAD_REQUEST &&
  status < HTTP_STATUS.INTERNAL_SERVER_ERROR;

// eslint-disable-next-line max-params -- Express recognizes an error handler by its four parameters
const onError: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = (err as { status?: unknown } | null)?.status;
  if (isClientError(status)) {
    res.status(status).json({ error: "BAD_REQUEST" });
    return;
  }
  console.error(err);
  res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json({ error: "INTERNAL" });
};

/**
 * The API (§5) behind the host guard, plus the demo's fake endpoints.
 *
 * @param deps - Everything the app reaches outside itself, so tests can replace it.
 * @returns An app without the SPA, which the caller adds after it.
 */
export function createApp(deps: AppDeps): Express {
  const { config } = deps;
  const sessions = new Sessions(deps);

  const app = express();
  // First, so every response carries the headers: API, demo endpoints, guard rejections and the SPA added later.
  app.use(noFraming);
  app.use(hostGuard(config.port));
  if (config.demo) addDemoEndpoints(app, deps, sessions);
  app.use("/api", csrfGuard(config.port), express.json({ limit: "100kb" }));

  addStatusRoute(app, deps, sessions);
  addAuthRoutes(app, deps, sessions);
  addScanRoutes(app, deps, sessions);
  addUnsubscribeRoute(app, deps, sessions);
  addManualDoneRoute(app, deps, sessions);
  addJobRoute(app, deps);

  // Unknown API paths must not fall through to the SPA mounted after this.
  app.use("/api", (_req, res) => {
    res.status(HTTP_STATUS.NOT_FOUND).json({ error: "NOT_FOUND" });
  });
  app.use(onError);
  return app;
}
