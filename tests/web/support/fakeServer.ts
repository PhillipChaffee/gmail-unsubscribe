import { vi } from "vitest";
import type {
  Job,
  ScanResult,
  StatusResponse,
  Subscription,
} from "../../../shared/types";
import { SIGNED_IN } from "./fixtures";

const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const HTTP_NOT_FOUND = 404;

type Route = `${"GET" | "POST"} /api/${string}`;
type Reply = () => Response | Promise<Response>;

interface SentRequest {
  route: string;
  body: unknown;
}

/**
 * A JSON answer from the API.
 * @param body - What the page parses.
 * @param status - The HTTP status, 200 unless given.
 * @returns A fresh response, since a body can be read only once.
 */
export function json(body: unknown, status = HTTP_OK): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The API behind a stubbed `fetch`, the only boundary the browser UI has. */
export class FakeServer {
  status: StatusResponse = SIGNED_IN;
  /** The scan it holds; null after a restart. */
  scan: ScanResult | null = null;
  /** The id the next scan or unsubscribe job gets. */
  nextJobId = "job-1";
  readonly requests: SentRequest[] = [];
  readonly #jobs = new Map<string, Job>();
  readonly #replies = new Map<string, Reply>();

  constructor() {
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
      this.#answer(path, init),
    );
  }

  /**
   * Makes it hold a scan with these rows.
   * @param subscriptions - The rows the page loads.
   * @param skipped - How many emails the scan couldn't read.
   */
  holdScan(subscriptions: Subscription[], skipped = 0): void {
    this.scan = { scannedAt: 0, subscriptions, skipped };
  }

  /**
   * Sets what the next poll of a job sees.
   * @param job - The job's current state, replacing any earlier one.
   */
  setJob(job: Job): void {
    this.#jobs.set(job.id, job);
  }

  /**
   * Overrides one route until the test ends.
   * @param route - Method and path, such as `POST /api/scan`.
   * @param reply - Builds the answer of each request.
   */
  on(route: Route, reply: Reply): void {
    this.#replies.set(route, reply);
  }

  /**
   * The bodies the page sent to one route.
   * @param route - Method and path, such as `POST /api/scan`.
   * @returns One entry per request, oldest first.
   */
  sentTo(route: Route): unknown[] {
    return this.requests.filter((r) => r.route === route).map((r) => r.body);
  }

  async #answer(path: string, init?: RequestInit): Promise<Response> {
    const route = `${init?.method ?? "GET"} ${path}`;
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.requests.push({ route, body });
    return (this.#replies.get(route) ?? this.#defaultReply(route))();
  }

  #defaultReply(route: string): Reply {
    switch (route) {
      case "GET /api/status":
        return () => json(this.status);
      case "GET /api/scan/latest":
        return () => this.#found(this.scan);
      case "POST /api/scan":
      case "POST /api/unsubscribe":
        return () => json({ jobId: this.nextJobId }, HTTP_ACCEPTED);
      case "POST /api/manual-done":
      case "POST /api/auth/logout":
        return () => json({ ok: true });
      default:
        return () =>
          this.#found(this.#jobs.get(route.replace("GET /api/jobs/", "")));
    }
  }

  #found(body: unknown): Response {
    return body ? json(body) : json({ error: "NOT_FOUND" }, HTTP_NOT_FOUND);
  }
}
