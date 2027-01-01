import type { RequestHandler } from "express";
import type { ScanResult } from "../shared/types";
import type { AppDeps } from "./appDeps";
import { AuthExpiredError } from "./gmail/types";
import { HTTP_STATUS } from "./httpStatus";
import type { JobControl } from "./jobs";
import type { RunnerDeps } from "./unsub/runner";

/** What the app remembers about one sign-in. */
interface Session {
  scan?: ScanResult;
  email?: string;
}

/**
 * Thrown into a job whose session ended (sign-in, logout, demo reset). It is an AuthExpiredError, so the
 * scanner and runner stop on it without recording anything.
 */
class SessionEndedError extends AuthExpiredError {
  constructor() {
    super("The session ended while the job was running");
    this.name = "SessionEndedError";
  }
}

/** Owns the current session and keeps jobs started in an earlier one away from it. */
export class Sessions {
  // Replaced, never cleared in place, on sign-in, logout and demo reset. A job still running from before
  // then writes only to the old object, so its result can't leak into the new session, and its
  // jobDeps stop it from touching Gmail or history again.
  private live: Session = {};

  constructor(private readonly deps: AppDeps) {}

  /**
   * Jobs must hold on to the object they started with, not read this again.
   *
   * @returns The session that requests arriving now belong to.
   */
  get current(): Session {
    return this.live;
  }

  /**
   * Forgets the scan, the cached email and the jobs; a still-running job stops (jobDeps). Gmail calls that
   * wait for a retry are dropped, as they would run later with the next account's credentials.
   */
  end(): void {
    this.live = {};
    this.deps.gmail.cancelPending?.(new SessionEndedError());
    this.deps.jobs.clear();
  }

  /**
   * Demo mode counts as signed in.
   *
   * @returns Whether the Gmail routes are open.
   */
  isSignedIn(): boolean {
    const { auth, config } = this.deps;
    return auth ? auth.isSignedIn() : config.demo;
  }

  /**
   * What a job started in session `s` runs with. Once that session ends, every Gmail call, URL check,
   * one-click POST and history write throws SessionEndedError instead of running, and a call already
   * in flight has its result dropped. The job stops there: nothing reaches the next session's mailbox
   * or history, and jobBody doesn't mark the sign-in expired. (jobs.clear() forgets the job, so
   * without this a second job could start while the first kept going.)
   *
   * @param s - The session that was current when the job started.
   * @returns The app's own dependencies, each call checked against the live session.
   */
  jobDeps(s: Session): RunnerDeps {
    const { gmail, history, checkUrl, postOneClick, now } = this.deps;
    const ensureLive = () => {
      if (s !== this.live) throw new SessionEndedError();
    };
    const whileLive = async <R>(call: () => Promise<R>): Promise<R> => {
      ensureLive();
      try {
        return await call();
      } finally {
        ensureLive();
      }
    };
    return {
      gmail: {
        getProfileEmail: () => whileLive(() => gmail.getProfileEmail()),
        listMessageIds: (query) => whileLive(() => gmail.listMessageIds(query)),
        getMessageMetadata: (id) =>
          whileLive(() => gmail.getMessageMetadata(id)),
        sendRaw: (rfc822) => whileLive(() => gmail.sendRaw(rfc822)),
        archive: (ids) => whileLive(() => gmail.archive(ids)),
        trash: (ids) => whileLive(() => gmail.trash(ids)),
      },
      history: {
        set: (sender, entry) => whileLive(() => history.set(sender, entry)),
      },
      checkUrl: (url) => whileLive(() => checkUrl(url)),
      postOneClick: (url) => whileLive(() => postOneClick(url)),
      now,
    };
  }

  /**
   * Job body wrapper: an expired sign-in fails the job and signs the user out (§10), unless the session was
   * reset meanwhile.
   *
   * @param s - The session that was current when the job started.
   * @param body - The work itself; it must reach Gmail and history only through `jobDeps(s)`.
   * @returns A body to hand to JobRegistry.start.
   */
  jobBody(
    s: Session,
    body: (ctl: JobControl) => Promise<void>,
  ): (ctl: JobControl) => Promise<void> {
    return async (ctl) => {
      try {
        await body(ctl);
      } catch (err) {
        if (err instanceof AuthExpiredError && s === this.live)
          await this.deps.auth?.markExpired();
        throw err;
      }
    };
  }

  /**
   * Cached per session. Auth expiry signs the user out, unless the session was replaced meanwhile; other
   * errors just leave the email out.
   *
   * @returns The signed-in account's address, if Gmail gave one.
   */
  async profileEmail(): Promise<string | undefined> {
    const s = this.live;
    try {
      return (s.email ??= await this.deps.gmail.getProfileEmail());
    } catch (err) {
      if (!(err instanceof AuthExpiredError))
        console.warn(
          "Could not read the Gmail profile:",
          err instanceof Error ? err.message : err,
        );
      else if (s === this.live) await this.deps.auth?.markExpired();
      return undefined;
    }
  }
}

/**
 * Keeps a route for signed-in users; demo mode counts as signed in.
 *
 * @param sessions - Asked on every request, because a sign-in can expire at any time.
 * @returns Middleware that answers 401 NOT_SIGNED_IN to everyone else.
 */
export function requireSignedIn(sessions: Sessions): RequestHandler {
  return (_req, res, next) => {
    if (sessions.isSignedIn()) next();
    else res.status(HTTP_STATUS.UNAUTHORIZED).json({ error: "NOT_SIGNED_IN" });
  };
}
