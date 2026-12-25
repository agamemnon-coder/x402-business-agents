// docs/privacy/document-status.md and docs/privacy/where-data-is-processed.md (30 November): the status of every privacy
// and contract document, and where each store and processor handles the data. Each row is held to the file it is read
// from, so a row cannot claim a review, a signature or a location the repository does not record.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** A Markdown table's body rows (after the header and its rule), as cells. */
const rows = (md: string, header: string) => {
  const at = md.indexOf(header);
  expect(at, header).toBeGreaterThan(-1);
  return md.slice(at).split("\n").slice(2).filter((l) => l.startsWith("| ")).map((l) => l.slice(2, -2).split(" | "));
};
const flat = (s: string) => s.replace(/^> ?/gm, "").replace(/\s+/g, " ");

describe("the status of the privacy and contract documents", () => {
  const md = read("docs/privacy/document-status.md");
  const table = rows(md, "| Document | Where | Owner | Applies to | Status | What the document itself records |");

  it("lists the eight documents, each with an owner, what it applies to and a status, every link resolving", () => {
    expect(table.map((r) => r[0])).toEqual(["Privacy notice", "Data processing agreement (template)", "Subprocessor register", "Record of processing activities (RoPA, GDPR Art. 30)", "DPIA for the agents (GDPR Art. 35)", "Retention and deletion", "Incident response", "Owner checklist"]);
    for (const r of table) {
      expect(r).toHaveLength(6);
      expect({ doc: r[0], status: r[4] }).toEqual({ doc: r[0], status: expect.stringMatching(/^\*\*(draft|reviewed|signed)\*\*$/) });
      for (const m of r[1]!.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) if (!m[1]!.startsWith("http")) expect({ link: m[1], there: existsSync(new URL(`../docs/privacy/${m[1]}`, import.meta.url)) }).toEqual({ link: m[1], there: true });
    }
  });

  it("calls nothing reviewed or signed that its own document does not record as such", () => {
    expect(table.every((r) => r[4] === "**draft**")).toBe(true);
    const dpa = read("docs/compliance/templates/dpa.md");
    // 21 Dec 2026: version 1.1 fills the notice periods, the audit terms and the contacts 1.0 left blank; still unsigned, unreviewed.
    expect(dpa).toMatch(/\| The maintainer \| 1\.3 \| 25 December 2026 \| [^|]+\| No \| With nobody \|/);
    expect(read("docs/compliance/transfers.md")).toMatch(/\| Reviewed by counsel \|[\s\S]*?\| No \|/);
    for (const f of ["docs/compliance/gdpr.md", "docs/compliance/retention.md", "docs/compliance/incident-response.md"]) expect(read(f)).toMatch(/\| 1\.0 \| 26 November 2026 \| 26 May 2027/);
    expect(flat(read("docs/compliance/gdpr.md"))).toContain("Done by the maintainer; no data protection officer or data subject consulted.");
    expect(flat(read("docs/privacy/retention.md"))).toContain("must confirm them with a qualified adviser");
    expect(flat(read("docs/privacy/owner-checklist.md"))).toContain("Nothing here is done yet unless it says so.");
    expect(read("docs/compliance/third-parties.md")).toContain("Contracts: none yet");
    expect(read("src/redesign/privacy.ts")).toContain('"Compliant" is not said: nobody has audited it');
  });
});

describe("where the data is processed", () => {
  const md = read("docs/privacy/where-data-is-processed.md");
  const table = rows(md, "| Store or processor | What it holds or receives | Location, as the repository documents it | Read from |");
  const row = (name: string) => table.find((r) => r[0]!.startsWith(`**${name}**`))!;

  it("has one row per store and processor named, each location read from the files it cites", () => {
    expect(table.map((r) => /^\*\*([^*]+)\*\*/.exec(r[0]!)![1])).toEqual(["Cloudflare D1", "Cloudflare R2", "Cloudflare Durable Objects", "Cloudflare Workers Logs", "Anthropic", "Resend", "Twilio", "Airwallex"]);
    const cloud = read("cloud/wrangler.jsonc"), tryCfg = read("cloud/wrangler.try.jsonc"), inventory = flat(read("docs/privacy/data-inventory.md"));
    expect(row("Cloudflare D1")[2]).toContain("`--location weur`");
    // 10 Dec 2026: Purser Cloud's database is created in the EU jurisdiction; the demo's keeps the location hint.
    expect(cloud).toContain("wrangler d1 create purser-cloud --jurisdiction eu");
    expect(row("Cloudflare D1")[2]).toContain("`--jurisdiction eu`");
    expect(tryCfg).toContain("wrangler d1 create purser-try --location weur");
    expect(tryCfg).toContain('"placement": { "mode": "targeted", "region": "aws:eu-central-1" }');
    expect(row("Cloudflare D1")[2]).toContain("`aws:eu-central-1`");
    // No R2 bucket is bound yet (not enabled on the account); /privacy (src/redesign/privacy.ts) refuses one outside the EU.
    expect(cloud).not.toContain('"r2_buckets"');
    expect(row("Cloudflare R2")[2]).toContain("`--jurisdiction eu`");
    expect(inventory).toContain("Durable Objects and logs not pinned");
    for (const n of ["Cloudflare Durable Objects", "Cloudflare Workers Logs", "Airwallex"]) expect(row(n)[2]).toMatch(/^\*\*Not documented\*\*/);
    for (const f of ["cloud/wrangler.jsonc", "worker/wrangler.jsonc"]) expect(read(f)).not.toMatch(/"location_hint"|"jurisdiction"[^\n]*durable/i);
    // The three in the United States, as the inventory's subprocessor table and the transfers note give them.
    for (const n of ["Anthropic", "Resend", "Twilio"]) {
      expect(row(n)[2]).toBe("United States");
      expect(read("docs/compliance/transfers.md")).toMatch(new RegExp(`\\| \\*\\*${n}[^|]*\\*\\* \\| United States`));
    }
    expect(read("docs/compliance/transfers.md")).toContain("the production region is not documented in this repository");
  });

  it("is linked from the docs index and from the status page", () => {
    expect(read("docs/README.md")).toContain("(privacy/where-data-is-processed.md)");
    expect(read("docs/README.md")).toContain("(privacy/document-status.md)");
    expect(read("docs/privacy/document-status.md")).toContain("(where-data-is-processed.md)");
  });
});
