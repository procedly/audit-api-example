// A small client for the Procedly Audit API: POST /api/v1/audits.
// Reference: https://procedly.com/guides/api/audits

/** One conversation to audit. Only `conversation` is required. */
export interface AuditItem {
  /** Plain text with `Customer:` and `Agent:` lines, or the JSON of one conversation exported from your helpdesk. */
  conversation: string | Record<string, unknown>;
  /** Who handled it on your side. Default `ai`. */
  handled_by?: "ai" | "human";
  /** The ticket or chat number in your helpdesk. */
  ticket_id?: string;
  /** Name, email or id of the agent. */
  agent?: string;
  /** Leave it out to let Procedly find the published processes the conversation covers. */
  process_id?: string;
}

export interface Check {
  status: "ok" | "violation" | "not_seen" | "not_in_process" | "unchecked" | "before_start";
  label: string;
  message: string;
}

export type Verdict = "compliant" | "needs_review" | "violations";

/** One audited process in the conversation. */
export interface AuditedCase {
  audit_id: string;
  details_url?: string;
  process: { id: string; name: string; version: number };
  verdict: Verdict;
  summary: string;
  checks: Check[];
}

/** The result for one conversation, in the same order as the request. Only the fields this script uses. */
export interface AuditedResult extends AuditedCase {
  index: number;
  status: "audited" | "duplicate";
  ticket_id?: string;
  agent?: string;
  /** Every audited process in the conversation; the top-level fields repeat the first one. */
  cases: AuditedCase[];
}

/** No published process fits the conversation (`no_match`), or this conversation failed (`error`). */
export interface FailedResult {
  index: number;
  status: "no_match" | "error";
  error: { code: string; message: string };
}

export type AuditResult = AuditedResult | FailedResult;

/** The whole request failed, for example a wrong key (401) or no executions left (402). */
export class ProcedlyError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(`${status} ${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The API takes up to 10 conversations in one request. */
export const BATCH_SIZE = 10;

export async function auditBatch(items: AuditItem[], opts: { apiKey: string; baseUrl: string }): Promise<AuditResult[]> {
  let res: Response;
  let body: { results?: AuditResult[]; error?: { code: string; message: string } };
  try {
    res = await fetch(`${opts.baseUrl}/api/v1/audits`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ conversations: items }),
      // Ten conversations can take 1–2 minutes; the server answers within 300 seconds.
      signal: AbortSignal.timeout(300_000),
    });
  } catch (err) {
    // A timeout or a dropped connection: no answer at all (status 0). Sending the batch again is safe.
    throw new ProcedlyError(0, "network_error", err instanceof Error ? err.message : String(err));
  }
  try {
    body = await res.json();
  } catch {
    // A proxy or gateway answered instead of the API, for example 502 or 504 with an HTML page.
    throw new ProcedlyError(res.status, "invalid_response", `The answer wasn't JSON (${res.statusText}).`);
  }
  if (!res.ok || !body.results) {
    const retryAfter = Number(res.headers.get("retry-after")) || undefined;
    throw new ProcedlyError(res.status, body.error?.code ?? "unknown", body.error?.message ?? res.statusText, retryAfter);
  }
  return body.results;
}
