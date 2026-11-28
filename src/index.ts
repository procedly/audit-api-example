// Audit the conversations your helpdesk closed since the last run, then write a CSV and post a Slack summary.
// Run it once a night from cron or GitHub Actions. See README.md.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadClosedConversations } from "./export.ts";
import { BATCH_SIZE, ProcedlyError, auditBatch, type AuditItem, type AuditResult } from "./procedly.ts";
import { postToSlack, slackText, toCsv, toRows, type Row } from "./summary.ts";

const apiKey = process.env.PROCEDLY_API_KEY;
const baseUrl = (process.env.PROCEDLY_BASE_URL ?? "https://procedly.com").replace(/\/$/, "");
const conversationsDir = process.env.CONVERSATIONS_DIR ?? "sample-data/conversations";
const sinceHours = Number(process.env.SINCE_HOURS ?? 0);
const slackWebhook = process.env.SLACK_WEBHOOK_URL;

/** Item codes worth another try a bit later: the rate limit, a busy AI and a failed read. */
const TRANSIENT = new Set(["rate_limited", "ai_unavailable", "reading_failed", "internal_error"]);

/** Whole-request failures worth another try: no answer (0), the rate limit (429) and server or gateway errors (5xx). */
const retryable = (err: ProcedlyError) => err.status === 0 || err.status === 429 || err.status >= 500;

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Step 2: send one batch, waiting and trying again after a timeout, the rate limit or a server error. */
async function sendBatch(items: AuditItem[]): Promise<AuditResult[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await auditBatch(items, { apiKey: apiKey!, baseUrl });
    } catch (err) {
      if (err instanceof ProcedlyError && retryable(err) && attempt < 3) {
        const wait = err.retryAfterSeconds ?? 60;
        console.log(`${err.message.replace(/\.?$/, ".")} Trying again in ${wait} s.`);
        await sleep(wait);
        continue;
      }
      throw err;
    }
  }
}

async function main() {
  if (!apiKey) {
    console.error("Set PROCEDLY_API_KEY. An admin creates keys in Procedly under Settings → API keys.");
    process.exit(1);
  }
  const since = sinceHours > 0 ? new Date(Date.now() - sinceHours * 3_600_000) : new Date(0);
  const items = await loadClosedConversations(conversationsDir, since);
  console.log(`${items.length} closed conversation(s) to audit.`);
  if (!items.length) return;

  // Step 3: collect a result for every conversation, in batches of up to 10.
  const results = new Map<AuditItem, AuditResult>();
  let stopped: ProcedlyError | undefined;
  for (let i = 0; i < items.length && !stopped; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    try {
      const batchResults = await sendBatch(batch);
      batch.forEach((item, j) => results.set(item, batchResults[j]!));
      console.log(`Batch ${i / BATCH_SIZE + 1}: ${batchResults.map((r) => r.status).join(", ")}`);
    } catch (err) {
      if (!(err instanceof ProcedlyError)) throw err;
      // 401 (key), 400 (body), 402 (no executions left) or still failing after 3 tries: stop, but keep what we have.
      console.error(err.message);
      stopped = err;
    }
  }

  // Conversations that hit the rate limit or a busy AI get one more try after a pause.
  const retry = [...results].filter(([, r]) => r.status === "error" && TRANSIENT.has(r.error.code)).map(([item]) => item);
  if (retry.length && !stopped) {
    console.log(`Trying ${retry.length} conversation(s) again in 60 s.`);
    await sleep(60);
    for (let i = 0; i < retry.length; i += BATCH_SIZE) {
      const batch = retry.slice(i, i + BATCH_SIZE);
      try {
        const batchResults = await sendBatch(batch);
        batch.forEach((item, j) => results.set(item, batchResults[j]!));
      } catch (err) {
        if (!(err instanceof ProcedlyError)) throw err;
        console.error(err.message);
        break;
      }
    }
  }

  // Step 4: a CSV for the record, a Slack message for the team.
  const rows: Row[] = [...results].flatMap(([item, result]) => toRows(item, result));
  const date = new Date().toISOString().slice(0, 10);
  await mkdir("out", { recursive: true });
  const file = join("out", `audits-${date}.csv`);
  await writeFile(file, toCsv(rows));
  console.log(`Wrote ${rows.length} row(s) to ${file}.`);

  const text = slackText(rows, date);
  if (slackWebhook) {
    await postToSlack(slackWebhook, text);
    console.log("Posted the summary to Slack.");
  } else {
    console.log(text);
  }
  if (stopped) process.exit(1);
}

await main();
