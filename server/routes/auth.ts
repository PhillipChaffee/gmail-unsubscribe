import type { Express, Response } from "express";
import type { AppDeps } from "../appDeps";
import {
  InvalidStateError,
  TokenExchangeError,
  type GoogleAuth,
} from "../auth/google";
import { HTTP_STATUS } from "../httpStatus";
import type { Sessions } from "../session";

const BAD_STATE_PAGE =
  'Sign-in link expired or invalid. <a href="/">Try again</a>';
const MAX_REASON = 200;
const GOOGLE_ERROR_CODE = /^[a-z_]{1,64}$/;

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/**
 * The page the browser lands on when sign-in didn't complete.
 *
 * @param res - Closed by this call.
 * @param status - Tells a user's mistake (4xx) from a server-side failure (5xx).
 * @param message - Plain text; it is escaped here.
 */
function sendSignInProblem(
  res: Response,
  status: number,
  message: string,
): void {
  res
    .status(status)
    .type("html")
    .send(
      `${escapeHtml(message)} <a href="/api/auth/login">Try again</a> · <a href="/">Back to the app</a>`,
    );
}

/**
 * Google redirects with ?error= when the user cancels (access_denied) or the request was refused.
 *
 * @param res - Closed by this call.
 * @param error - The raw query value, which anyone can set.
 */
function sendGoogleRefusal(res: Response, error: unknown): void {
  if (error === "access_denied") {
    sendSignInProblem(res, HTTP_STATUS.BAD_REQUEST, "Sign-in was cancelled.");
    return;
  }
  // The query is attacker-reachable (no state needed here): show and log only a Google-style error
  // code, so another site can't put its own words on this origin or inject lines into the terminal.
  const reason =
    typeof error === "string" && GOOGLE_ERROR_CODE.test(error)
      ? error
      : "unknown error";
  console.warn(`Google sign-in failed: ${reason}`);
  sendSignInProblem(res, HTTP_STATUS.BAD_REQUEST, `Sign-in failed: ${reason}`);
}

/**
 * Explains a sign-in that failed after Google sent the user back.
 *
 * @param res - Closed by this call.
 * @param err - What handleCallback threw.
 */
function sendCallbackFailure(res: Response, err: unknown): void {
  if (err instanceof InvalidStateError) {
    res.status(HTTP_STATUS.BAD_REQUEST).type("html").send(BAD_STATE_PAGE);
    return;
  }
  // A rejected code exchange is most often a wrong GOOGLE_CLIENT_SECRET; say so in the tab and the terminal.
  // Only the reason is logged: never the error object, whose request config holds the code.
  const exchange = err instanceof TokenExchangeError;
  const reason = exchange
    ? err.reason
    : (err instanceof Error ? err.message : String(err)).slice(0, MAX_REASON);
  console.warn(`Google sign-in failed: ${reason}`);
  sendSignInProblem(
    res,
    exchange ? HTTP_STATUS.BAD_GATEWAY : HTTP_STATUS.INTERNAL_SERVER_ERROR,
    `Sign-in failed: ${reason}`,
  );
}

/**
 * The OAuth redirect there and back, for when Google sign-in is configured.
 *
 * @param app - Must already have the host guard in front.
 * @param auth - Holds the OAuth states and the tokens.
 * @param sessions - A completed sign-in ends the current session.
 */
function addGoogleSignInRoutes(
  app: Express,
  auth: GoogleAuth,
  sessions: Sessions,
): void {
  app.get("/api/auth/login", (_req, res) => {
    res.redirect(HTTP_STATUS.FOUND, auth.createAuthUrl());
  });

  app.get("/api/auth/callback", async (req, res) => {
    const { code, state, error } = req.query;
    if (error !== undefined) {
      sendGoogleRefusal(res, error);
      return;
    }
    try {
      await auth.handleCallback(
        typeof code === "string" ? code : undefined,
        typeof state === "string" ? state : undefined,
      );
    } catch (err) {
      sendCallbackFailure(res, err);
      return;
    }
    // A new sign-in, possibly as another Google account, starts a new session like logout does: the
    // old account's scan rows must not be unsubscribed (or cleaned up) against the new mailbox.
    sessions.end();
    res.redirect(HTTP_STATUS.FOUND, "/");
  });
}

/**
 * Adds sign-in and sign-out. Without OAuth (demo, unconfigured) there is no sign-in route, so it is a 404.
 *
 * @param app - Must already have the host and CSRF guards in front.
 * @param deps - Only the optional GoogleAuth matters here.
 * @param sessions - Ended by a sign-in and by a sign-out.
 */
export function addAuthRoutes(
  app: Express,
  deps: AppDeps,
  sessions: Sessions,
): void {
  const { auth } = deps;
  if (auth) addGoogleSignInRoutes(app, auth, sessions);

  app.post("/api/auth/logout", async (_req, res) => {
    // End the session first: a running job stops before revoking empties the credentials under it.
    sessions.end();
    await auth?.logout();
    res.json({ ok: true });
  });
}
