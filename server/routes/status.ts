import type { Express } from "express";
import type { StatusResponse } from "../../shared/types";
import type { AppDeps } from "../appDeps";
import type { Sessions } from "../session";

const DEMO_EMAIL = "demo@example.com";

/**
 * Adds GET /api/status, which the UI polls to decide what to show.
 *
 * @param app - Must already have the host guard in front.
 * @param deps - Supplies the config, the auth state and the active job.
 * @param sessions - Supplies the sign-in, the profile email and the scan.
 */
export function addStatusRoute(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { config, auth, jobs } = deps;
  const email = () => {
    if (config.demo) return DEMO_EMAIL;
    return sessions.isSignedIn() ? sessions.profileEmail() : undefined;
  };

  app.get("/api/status", async (_req, res) => {
    // Read before the other fields: an expired sign-in found here changes them.
    const address = await email();
    const body: StatusResponse = {
      configured: config.configured,
      demo: config.demo,
      signedIn: sessions.isSignedIn(),
      hasScan: sessions.current.scan !== undefined,
    };
    if (address) body.email = address;
    if (auth?.authError) body.authError = auth.authError;
    const active = jobs.active;
    if (active) body.activeJobId = active.id;
    res.json(body);
  });
}
