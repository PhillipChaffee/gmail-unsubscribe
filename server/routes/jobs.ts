import type { Express, Response } from "express";
import type { AppDeps } from "../appDeps";
import { HTTP_STATUS } from "../httpStatus";
import type { JobRegistry } from "../jobs";

/**
 * Answers a request that tried to start a job: 202 with its id, or 409 with the one already running.
 *
 * @param res - Closed by this call.
 * @param started - What JobRegistry.start returned.
 */
export function sendJobStart(
  res: Response,
  started: ReturnType<JobRegistry["start"]>,
): void {
  if (started.ok)
    res.status(HTTP_STATUS.ACCEPTED).json({ jobId: started.job.id });
  else
    res.status(HTTP_STATUS.CONFLICT).json({ activeJobId: started.activeJobId });
}

/**
 * Adds GET /api/jobs/:id, polled for a job's progress and results.
 *
 * @param app - Must already have the host guard in front.
 * @param deps - The job registry, and the Gmail client for how long a limit holds the job back.
 */
export function addJobRoute(app: Express, deps: AppDeps): void {
  app.get("/api/jobs/:id", (req, res) => {
    const job = deps.jobs.get(req.params.id);
    if (!job) {
      res.status(HTTP_STATUS.NOT_FOUND).json({ error: "NOT_FOUND" });
      return;
    }
    const waitMs =
      job.state === "running" ? (deps.gmail.limitWaitMs?.() ?? 0) : 0;
    res.json(waitMs > 0 ? { ...job, waitMs } : job);
  });
}
