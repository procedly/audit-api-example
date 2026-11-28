// Step 4: turn the results into a CSV file and a short Slack message.

import type { AuditItem, AuditResult } from "./procedly.ts";

export interface Row {
  ticket_id: string;
  agent: string;
  handled_by: string;
  status: string;
  process: string;
  verdict: string;
  violations: string;
  summary: string;
  details_url: string;
}

/** One row per audited process; a conversation with no match or an error gets one row with the reason. */
export function toRows(item: AuditItem, result: AuditResult): Row[] {
  const base = { ticket_id: item.ticket_id ?? "", agent: item.agent ?? "", handled_by: item.handled_by ?? "ai", status: result.status };
  if ("error" in result) {
    return [{ ...base, process: "", verdict: "", violations: "", summary: `${result.error.code}: ${result.error.message}`, details_url: "" }];
  }
  return result.cases.map((c) => ({
    ...base,
    process: `${c.process.name} v${c.process.version}`,
    verdict: c.verdict,
    violations: c.checks
      .filter((check) => check.status === "violation")
      .map((check) => check.label)
      .join("; "),
    summary: c.summary,
    details_url: c.details_url ?? "",
  }));
}

const COLUMNS: (keyof Row)[] = ["ticket_id", "agent", "handled_by", "status", "process", "verdict", "violations", "summary", "details_url"];

export function toCsv(rows: Row[]): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

export function slackText(rows: Row[], date: string): string {
  const audited = rows.filter((r) => r.verdict);
  const count = (v: string) => audited.filter((r) => r.verdict === v).length;
  const lines = [
    `*Procedly audit, ${date}*: ${audited.length} audited, ${count("compliant")} compliant, ` +
      `${count("needs_review")} need a look, ${count("violations")} with violations.`,
  ];
  for (const r of audited.filter((r) => r.verdict === "violations").slice(0, 10)) {
    const ticket = r.details_url ? `<${r.details_url}|${r.ticket_id || "audit"}>` : r.ticket_id;
    lines.push(`• ${ticket} (${r.agent}, ${r.process}): ${r.violations}`);
  }
  const failed = rows.filter((r) => r.status === "error").length;
  if (failed) lines.push(`${failed} conversation(s) failed; see the CSV.`);
  return lines.join("\n");
}

export async function postToSlack(webhookUrl: string, text: string): Promise<void> {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Slack answered ${res.status}`);
}
