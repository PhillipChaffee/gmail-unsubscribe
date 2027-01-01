import type { Express } from "express";
import type { AppDeps } from "../appDeps";
import { HTTP_STATUS } from "../httpStatus";
import { scanMailbox } from "../scan/scanner";
import { requireSignedIn, type Sessions } from "../session";
import { sendJobStart } from "./jobs";

/**
 * Adds the routes that start a scan and read the latest one.
 *
 * @param app - Must already have the host and CSRF guards in front.
 * @param deps - Supplies the history, the job registry and the clock.
 * @param sessions - Holds the scan result, so it goes away with the session.
 */
export function addScanRoutes(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { history, jobs, now } = deps;
  app.post("/api/scan", requireSignedIn(sessions), (_req, res) => {
    const session = sessions.current;
    const { gmail } = sessions.jobDeps(session);
    const run = sessions.jobBody(session, async (ctl) => {
      session.scan = await scanMailbox({
        gmail,
        history,
        now,
        onProgress: ctl.setProgress,
      });
    });
    sendJobStart(res, jobs.start("scan", [], run));
  });

  app.get("/api/scan/latest", requireSignedIn(sessions), (_req, res) => {
    const { scan } = sessions.current;
    if (scan) res.json(scan);
    else res.status(HTTP_STATUS.NOT_FOUND).json({ error: "NO_SCAN" });
  });
}
