// The deletion drill (24 Dec 2026; ISO/IEC 27001 A.8.10, SOC 2 C1.2): what happens to a company's data when it leaves,
// played on a local copy of Purser Cloud with made-up companies and the product's own routes and purge. Three companies
// each get people, a key, an alert target, an e-mailed invoice, an uploaded one and a staged export. One leaves, one
// leaves under a legal hold, one stays. The drill counts every row and every stored file of each company before and
// after, reads the clock at day 29 and at day 32, and puts the left company's encrypted files back afterwards, as a
// backup would, to see whether they still open. Counts only: the record holds no name and no id.
//
// It is a drill on test data. It does not show that the daily job ran on the hosted service, nor anything about copies in
// backups kept elsewhere, except that a file put back no longer opens here.
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { receiveEmail } from "../../cloud/src/mail.js";
import { purgeExpired } from "../../cloud/src/privacy.js";
import { useFieldKey } from "../../cloud/src/sealedFields.js";
import { EN } from "../../test/fakes/apInvoices.js";
import { emlWith, pdfOf } from "../../test/fakes/pdf.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "../../test/support/cloud.js";

export interface DeletionStep { id: string; what: string; pass: boolean; detail: string }
export interface DeletionRecord {
  format: "purser-deletion-drill/v1"; date: string; commit: string | null; node: string; pass: boolean;
  counts: Record<"leaves" | "held" | "stays", { rows_before: number; files_before: number; rows_after: number; files_after: number }>;
  tables_read: number; tables_filled: number; steps: DeletionStep[]; not_shown: string[];
}
type Who = keyof DeletionRecord["counts"];
const WHO: readonly Who[] = ["leaves", "held", "stays"];
const DAY = 86_400_000;
/** What stays of a purged company, on purpose, and why (docs/privacy/retention.md, docs/privacy/data-inventory.md). */
export const STAYS_AFTER_PURGE: Readonly<Record<string, string>> = {
  tenants: "its closed address, so no other company ever gets it; the name reads [purged]",
  erasures: "the record of the deletion itself",
  copies_elsewhere: "what was asked of other services, by which day and what came of it: a year after the last of it is done",
  pilot_agreement: "the contract: to 31 December of its seventh year",
  pilot_agreement_texts: "the hashes of that contract's texts: they go with it",
  security_log: "the platform's security log: a year",
};
/** One-time sign-in questions: the daily job drops spent ones in every company, so they say nothing about a company being whole. */
const SPENT = "challenges";

export const NOT_SHOWN = [
  "A restore of the whole database, possible up to 30 days back: it brings the documents and their keys back together, so they open again. The company must then be purged again.",
  "That the daily job ran on the hosted service: its own log line (retention_run) shows that, on the day it is read.",
  "Copies in a backup kept elsewhere: Purser deletes none there. The leaving puts them on a list for the owner, with a day (cloud/src/copiesElsewhere.ts).",
  "The tables in which the company that left had no row: that each of those is purged too is held by test/privacy-coverage.test.ts.",
  "What a sub-processor keeps of its own.",
];

const filesUnder = (d: string): string[] => (existsSync(d) ? readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? filesUnder(p) : [p]; }) : []);

/** Every table with a column that names the company, and how many of its rows are this company's. */
async function rowsOf(c: TestCloud, id: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const { name } of await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const cols = (await c.env.sql.all<{ name: string }>(`SELECT name FROM pragma_table_info('${name}')`)).map((x) => x.name);
    const col = name === "tenants" ? "id" : cols.find((x) => x === "tenant_id" || x === "tenant");
    if (!col) continue;
    out.set(name, (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM "${name}" WHERE "${col}" = ?`, [id]))!.n);
  }
  return out;
}
const sum = (m: Map<string, number>, spent = false): number => [...m].reduce((n, [t, k]) => n + (t in STAYS_AFTER_PURGE || (t === SPENT && !spent) ? 0 : k), 0);

async function company(c: TestCloud, slug: string): Promise<TestTenant> {
  const t = await c.tenant(slug);
  const ok = (r: { status: number; json: unknown }) => { if (r.status >= 300) throw new Error(`deletion drill: ${slug} answered ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`); return r as { status: number; json: Record<string, unknown> }; };
  const asOwner = async () => stepUpHeaders(c, t.session, t.ownerPasskey);
  await addPerson(c, slug, t.session, "cfo", "Test Person");
  ok(await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await asOwner(), body: { channel: "email", target: `cfo@${slug}.example` } }));
  const pdf = await pdfOf(EN);
  const raw = new Uint8Array(emlWith(pdf, "invoice.pdf"));
  await receiveEmail(c.env.sql, c.env.blobs, { from: "billing@supplier.example", to: `${slug}@in.purser.test`, raw, rawSize: raw.length, setReject: (r) => { throw new Error(`deletion drill: mail refused: ${r}`); } }, { domain: "in.purser.test", now: c.clock.now });
  ok(await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "invoice.pdf", mime: "application/pdf", base64: pdf.toString("base64") } }));
  const x = ok(await c.req("POST", "/v1/export/staged", { key: t.session, headers: await asOwner() })).json.id as string;
  await c.env.sql.run("UPDATE exports SET downloaded_at = ? WHERE id = ?", [c.clock.now.toISOString(), x]);
  return t;
}

/** Runs the drill. `purge` is the product's own; a test hands in a broken one to see the drill say so. */
export async function runDeletionDrill(purge: typeof purgeExpired = purgeExpired): Promise<Pick<DeletionRecord, "counts" | "tables_read" | "tables_filled" | "steps" | "pass">> {
  const steps: DeletionStep[] = [];
  const step = (id: string, what: string, pass: boolean, detail: string) => { steps.push({ id, what, pass, detail }); };
  // The sealing key of this run alone, made here and gone with the process.
  useFieldKey(randomBytes(32).toString("base64"));
  const c = testCloud({ engine: true });
  const kept = mkdtempSync(join(tmpdir(), "deletion-drill-"));
  try {
    const t = {} as Record<Who, TestTenant>;
    for (const w of WHO) t[w] = await company(c, `drill-${w}`);
    const files = (w: Who) => filesUnder(c.dir).filter((f) => f.includes(t[w].id));
    const before = {} as Record<Who, { rows: number; files: string[] }>;
    let tables = 0, filled = 0;
    const exportOf = async (w: Who) => (await c.env.sql.first<{ id: string }>("SELECT id FROM exports WHERE tenant_id = ?", [t[w].id]))!.id;
    for (const w of ["leaves", "held"] as const) {
      const r = await c.req("POST", "/v1/offboarding", { key: t[w].session, headers: await stepUpHeaders(c, t[w].session, t[w].ownerPasskey), body: { confirm: `drill-${w}`, export_id: await exportOf(w) } });
      if (r.status >= 300) throw new Error(`deletion drill: leaving answered ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
    }
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, ?, 'drill', 'a test hold')", [t.held.id, c.clock.now.toISOString()]);
    for (const w of WHO) { const m = await rowsOf(c, t[w].id); tables = m.size; if (w === "leaves") filled = [...m.values()].filter((n) => n > 0).length; before[w] = { rows: sum(m), files: files(w) }; }
    step("start", "each company has rows and stored files", WHO.every((w) => before[w].rows > 10 && before[w].files.length > 1), WHO.map((w) => `${w}: ${before[w].rows} rows, ${before[w].files.length} files`).join("; "));
    const oneFile = (await c.env.blobs.list(`t/${t.leaves.id}/`))[0]!;
    step("opens", "a stored file of the leaving company opens before it is purged", (await c.env.blobs.get(oneFile)) !== null, "1 file read");
    for (const f of before.leaves.files) { const to = join(kept, relative(c.dir, f)); mkdirSync(dirname(to), { recursive: true }); cpSync(f, to); }

    const left = c.clock.now.getTime();
    c.clock.now = new Date(left + 29 * DAY);
    const early = await purge(c.env.sql, c.env.blobs, c.clock.now, c.env.engine);
    step("day29", "a day before the 30 days end, nothing is deleted", early.length === 0 && sum(await rowsOf(c, t.leaves.id)) === before.leaves.rows, `${early.length} companies purged`);
    c.clock.now = new Date(left + 32 * DAY);
    const purged = await purge(c.env.sql, c.env.blobs, c.clock.now, c.env.engine);
    step("day32", "after the 30 days the job purges the company that left, and no other", purged.length === 1 && purged[0] === t.leaves.id, `${purged.length} company purged`);

    const after = {} as Record<Who, { rows: number; files: number }>;
    const rest: string[] = [];
    for (const w of WHO) { const m = await rowsOf(c, t[w].id); after[w] = { rows: sum(m, w === "leaves"), files: files(w).length }; if (w === "leaves") rest.push(...[...m].filter(([k, n]) => n > 0 && !(k in STAYS_AFTER_PURGE)).map(([k]) => k)); }
    step("gone", "no row and no file of it is left, but the six kinds of row kept on purpose", after.leaves.rows === 0 && after.leaves.files === 0, rest.length ? `rows left in ${rest.join(", ")}` : "0 rows, 0 files");
    step("held", "the company under a legal hold is whole", after.held.rows === before.held.rows && after.held.files === before.held.files.length, `${after.held.rows} rows, ${after.held.files} files`);
    step("stays", "the company that stayed is whole", after.stays.rows === before.stays.rows && after.stays.files === before.stays.files.length, `${after.stays.rows} rows, ${after.stays.files} files`);

    cpSync(kept, c.dir, { recursive: true });
    let opened = false, said = "read as nothing";
    try { opened = (await c.env.blobs.get(oneFile)) !== null; } catch (e) { said = e instanceof Error ? e.constructor.name : "refused"; }
    step("shredded", "its encrypted files put back alone, without the database: they do not open, their key went with its rows", files("leaves").length === before.leaves.files.length && !opened, opened ? "a file opened" : `refused: ${said}`);
    const counts = Object.fromEntries(WHO.map((w) => [w, { rows_before: before[w].rows, files_before: before[w].files.length, rows_after: after[w].rows, files_after: after[w].files }])) as DeletionRecord["counts"];
    return { counts, tables_read: tables, tables_filled: filled, steps, pass: steps.every((s) => s.pass) };
  } finally { c.close(); useFieldKey(undefined); rmSync(kept, { recursive: true, force: true }); }
}

export const deletionMarkdown = (r: DeletionRecord): string => `# The deletion drill

**${r.pass ? "Passed" : "FAILED"} on ${r.date}**, on a local copy of Purser Cloud with three made-up companies. Made by
\`npm run drill:deletion -- record\` ([src/ops/deletionDrill.ts](../../src/ops/deletionDrill.ts)); counts only. The same
numbers for a machine: [deletion-drill.json](deletion-drill.json).

| Company | Rows before | Files before | Rows after | Files after |
|---|---|---|---|---|
${WHO.map((w) => `| ${{ leaves: "Left", held: "Left, under a legal hold", stays: "Stayed" }[w]} | ${r.counts[w].rows_before} | ${r.counts[w].files_before} | ${r.counts[w].rows_after} | ${r.counts[w].files_after} |`).join("\n")}

Rows are counted in the ${r.tables_read} tables that name a company; it had rows in ${r.tables_filled} of them. Not counted, because it stays on purpose:

${Object.entries(STAYS_AFTER_PURGE).map(([t, why]) => `- \`${t}\`: ${why}`).join("\n")}

Nor are one-time sign-in questions (\`${SPENT}\`) before the purge: the job drops spent ones in every company.

| Step | Result | Detail |
|---|---|---|
${r.steps.map((s) => `| ${s.what} | ${s.pass ? "pass" : "**FAIL**"} | ${s.detail} |`).join("\n")}

Not shown by this drill:

${r.not_shown.map((x) => `- ${x}`).join("\n")}
`;
