import type {
  BusyResponse,
  Job,
  JobStartResponse,
  ScanResult,
  StatusResponse,
  UnsubscribeRequest,
} from "../shared/types";

/** How often the UI polls a running job (Global Constraints). */
const POLL_INTERVAL_MS = 500;

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

export type StartJob =
  { ok: true; jobId: string } | { ok: false; activeJobId: string };

/** A non-OK API response. `code` is the body's `error` field ('' when there is none). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(
      code
        ? `Request failed: ${code} (HTTP ${String(status)})`
        : `Request failed (HTTP ${String(status)})`,
    );
    this.name = "ApiError";
  }
}

/**
 * Sends a JSON body. Mutating routes require a JSON Content-Type (§9).
 * @param path - The route, such as `/api/scan`.
 * @param body - Serialized as JSON.
 * @returns The raw response, whatever its status.
 */
const post = (path: string, body: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/**
 * Reads an answer that has no other meaning than success or failure.
 * @param res - The response to consume.
 * @returns The parsed body; a non-OK response rejects with ApiError.
 */
async function readJson<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  const body: unknown = await res.json().catch(() => null);
  const code =
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
      ? body.error
      : "";
  throw new ApiError(res.status, code);
}

/**
 * Reads an answer whose 404 means "nothing there".
 * @param res - The response to consume.
 * @returns The parsed body, or null for a 404.
 */
async function readOrNull<T>(res: Response): Promise<T | null> {
  return res.status === HTTP_NOT_FOUND ? null : readJson<T>(res);
}

/**
 * Reads the answer to starting a job.
 * @param res - The response to consume.
 * @returns The new job's id, or the running job's when the server is busy (409).
 */
async function readStart(res: Response): Promise<StartJob> {
  if (res.status === HTTP_CONFLICT)
    return {
      ok: false,
      activeJobId: ((await res.json()) as BusyResponse).activeJobId,
    };
  return { ok: true, jobId: (await readJson<JobStartResponse>(res)).jobId };
}

/** The HTTP API (§5). Non-OK responses reject with ApiError, except where null or a busy result is listed. */
export const api = {
  async status(): Promise<StatusResponse> {
    return readJson<StatusResponse>(await fetch("/api/status"));
  },
  async startScan(): Promise<StartJob> {
    return readStart(await post("/api/scan", {}));
  },
  /**
   * Reads the scan in the server's memory.
   * @returns The scan, or null when the server holds none (404).
   */
  async latestScan(): Promise<ScanResult | null> {
    return readOrNull<ScanResult>(await fetch("/api/scan/latest"));
  },
  async startUnsubscribe(req: UnsubscribeRequest): Promise<StartJob> {
    return readStart(await post("/api/unsubscribe", req));
  },
  /**
   * Reads a job once.
   * @param id - The id its start returned.
   * @returns The job, or null when the server doesn't know it (404, e.g. after a restart).
   */
  async job(id: string): Promise<Job | null> {
    return readOrNull<Job>(await fetch(`/api/jobs/${encodeURIComponent(id)}`));
  },
  async manualDone(sender: string): Promise<void> {
    await readJson(await post("/api/manual-done", { sender }));
  },
  async logout(): Promise<void> {
    await readJson(await post("/api/auth/logout", {}));
  },
};

/**
 * Polls a job: once right away, then every `intervalMs` while it is running. It stops by itself after
 * reporting a done or error job, or null (unknown job). A failed request is retried on the next tick.
 * @param id - The job to follow.
 * @param onUpdate - Gets every answer, the last one included.
 * @param intervalMs - The pause between polls.
 * @returns A cancel function; after cancelling, no further update is reported.
 */
export function pollJob(
  id: string,
  onUpdate: (job: Job | null) => void,
  intervalMs = POLL_INTERVAL_MS,
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    if (!cancelled) timer = setTimeout(() => void tick(), intervalMs);
  };
  const tick = async (): Promise<void> => {
    let job: Job | null;
    try {
      job = await api.job(id);
    } catch {
      next();
      return;
    }
    if (cancelled) return;
    onUpdate(job);
    if (job?.state === "running") next();
  };
  void tick();
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
