// Step 1: get the conversations your helpdesk closed since the last run.
//
// This sample reads JSON files from a folder, so it runs without any helpdesk account. In production, replace
// `loadClosedConversations` with a call to your helpdesk's API or a query on your data warehouse, for example
// "chats closed in the last 24 hours". Keep the same return shape.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AuditItem } from "./procedly.ts";

/** One exported conversation file. */
interface ExportedConversation {
  ticket_id: string;
  agent: string;
  handled_by: "ai" | "human";
  closed_at: string;
  conversation: string | Record<string, unknown>;
}

export async function loadClosedConversations(dir: string, since: Date): Promise<AuditItem[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const items: AuditItem[] = [];
  for (const file of files) {
    const c = JSON.parse(await readFile(join(dir, file), "utf8")) as ExportedConversation;
    if (new Date(c.closed_at) < since) continue;
    items.push({ conversation: c.conversation, ticket_id: c.ticket_id, agent: c.agent, handled_by: c.handled_by });
  }
  return items;
}
