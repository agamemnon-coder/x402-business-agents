// Shadow mode on the runner: a CSV's text in, the report as JSON, Markdown and HTML out (npm run shadow, src/cli/shadow.ts).
// The policy is Purser's secure defaults from a new, empty ledger in memory, with this replay's overrides; nothing is
// written anywhere but the files the command writes.

import { createHash } from "node:crypto";
import { openDb } from "../db/open.js";
import { parseShadowCsv, type CsvOptions } from "./csv.js";
import { shadowPolicyOf, type ShadowOverrides } from "./policy.js";
import { replayShadow, type ShadowAgents, type ShadowReport } from "./replay.js";
import { shadowHtml, shadowMarkdown } from "./report.js";

export interface ShadowFileOptions extends ShadowOverrides, CsvOptions {
  /** The file's name as the report shows it. */
  name: string;
  onFile?: "first" | "none";
  agents?: ShadowAgents;
}

export async function shadowFiles(csvText: string, o: ShadowFileOptions): Promise<{ report: ShadowReport; json: string; md: string; html: string }> {
  const parsed = parseShadowCsv(csvText, o.dates ? { dates: o.dates } : {});
  const db = openDb(":memory:");
  try {
    const policy = shadowPolicyOf(db, { ...(o.aloneLimit !== undefined ? { aloneLimit: o.aloneLimit } : {}), ...(o.values ? { values: o.values } : {}) });
    const report = await replayShadow(parsed, policy, {
      source: { name: o.name, sha256: createHash("sha256").update(csvText).digest("hex") },
      ...(o.onFile ? { onFile: o.onFile } : {}), ...(o.agents ? { agents: o.agents } : {}),
    });
    return { report, json: `${JSON.stringify(report, null, 1)}\n`, md: shadowMarkdown(report), html: shadowHtml(report) };
  } finally {
    db.close();
  }
}
