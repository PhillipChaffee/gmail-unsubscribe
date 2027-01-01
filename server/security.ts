import type { RequestHandler, Response } from "express";
import { HTTP_STATUS } from "./httpStatus";

const allowed = (port: number) => [
  `127.0.0.1:${String(port)}`,
  `localhost:${String(port)}`,
];

/**
 * Ends the request with a plain-text reason.
 *
 * @param res - Closed by this call, so the middleware must not call next as well.
 * @param status - The guard's refusal code.
 * @param why - Shown to whoever sent the request.
 */
function refuse(res: Response, status: number, why: string): void {
  res.status(status).type("text/plain").send(why);
}

/**
 * Forbids framing on every response. Otherwise any site could load the app in a hidden iframe: its
 * own same-origin requests pass the Host and CSRF guards, so a few redressed clicks would get past
 * the confirm dialog (clickjacking).
 *
 * @param _req - Unused; the headers don't depend on the request.
 * @param res - Gets both the legacy header and the CSP one.
 * @param next - Always called.
 */
export const noFraming: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  next();
};

/**
 * Rejects requests whose Host header is not the loopback address (DNS-rebinding defence).
 *
 * @param port - Where the app listens; any other port in the header is refused too.
 * @returns Middleware that answers 403 to a foreign or missing Host.
 */
export function hostGuard(port: number): RequestHandler {
  const hosts = allowed(port);
  return (req, res, next) => {
    const host = req.headers.host;
    if (host && hosts.includes(host)) next();
    else refuse(res, HTTP_STATUS.FORBIDDEN, "Forbidden host");
  };
}

/**
 * A request that carries an Origin must come from our own origin (browsers send one on every cross-site POST).
 *
 * @param port - Where the app listens, which is part of its origin.
 * @returns Middleware that answers 403 to a foreign Origin and lets a missing one through.
 */
export function originGuard(port: number): RequestHandler {
  const origins = allowed(port).map((h) => `http://${h}`);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin === undefined || origins.includes(origin)) next();
    else refuse(res, HTTP_STATUS.FORBIDDEN, "Forbidden origin");
  };
}

/**
 * Mutating requests must be JSON and, if they carry an Origin, come from our own origin.
 *
 * @param port - Where the app listens, which is part of its origin.
 * @returns Middleware that answers 415 to a non-JSON body type and 403 to a foreign Origin.
 */
export function csrfGuard(port: number): RequestHandler {
  const checkOrigin = originGuard(port);
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      next();
      return;
    }
    const type = req.headers["content-type"] ?? "";
    if (!/^application\/json\s*(;|$)/i.test(type)) {
      refuse(
        res,
        HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
        "Content-Type must be application/json",
      );
      return;
    }
    checkOrigin(req, res, next);
  };
}
