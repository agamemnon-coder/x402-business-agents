// controls:fresh. For every control of ./controls.ts: the proof that it happened, how old that proof is, and how old it may
// be. Read from the committed records, never typed. The dates of proofs a person must renew go into the company's one list of
// deadlines (../company/deadlines.ts, kind "proof"); this file adds no second list. Written out by scripts/controls-fresh.ts.
import { CONTROLS } from "./controls.js";
import type { Deadline, Item, Words } from "../company/api.js";
import { dateIn, dueItems, ends } from "../company/deadlines.js";
import { DAY_MS } from "../company/when.js";

/** Where a proof is read: the text of a file, and the files of a folder. */
export interface Repo { read(file: string): string; list(dir: string): readonly string[] }
type Json = Record<string, unknown>;

/** A dated record that something ran, and what must be true in it. The newest file counts when `file` holds a `*`. */
export interface RecordProof {
  kind: "record"; id: string; file: string;
  /** The field of the record that holds its date. */
  at: string;
  /** How many days it may be old. */
  days: number;
  /** What must hold in the record; a record of a failed run proves nothing. */
  holds: (r: Json) => boolean;
  says: string;
  /** How to make it again; `scheduled`: a workflow does, so it is not a task for the owner. */
  renew: string; scheduled?: true;
  title: Words;
}
/** A page with a document control table: proof that a person's reading of it is not overdue, and of nothing more. */
export interface PageProof { kind: "page"; file: string }
/** A test that runs on every change: the code does it, on made-up data. No record of a real use. */
export interface TestProof { kind: "test"; file: string }
export type Proof = RecordProof | PageProof | TestProof;

const num = (r: Json, path: string): number => { const v = path.split(".").reduce<unknown>((o, k) => (o as Json | undefined)?.[k], r); return typeof v === "number" ? v : NaN; };
const at = (r: Json, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o as Json | undefined)?.[k], r);

const QUARTER = 92, HALF_YEAR = 183;
/** The weekly run is meant to come every 7 days; its record reaches main by a pull request a person merges, so a month. */
const agentsRun = (id: string, says: string, holds: RecordProof["holds"]): RecordProof => ({
  kind: "record", id, file: "docs/runs/agents-nightly/latest.json", at: "ended_at", days: 31, scheduled: true, renew: "npm run agents:night",
  holds: (r) => r.status === "ok" && r.mode === "live" && holds(r), says, title: { en: "Run the agents on the test month", nl: "Laat de agents de testmaand doen" },
});
const gameday = (scenario: string, says: string, title: Words): RecordProof => ({
  kind: "record", id: `gameday-${scenario}`, file: `docs/evidence/gameday-${scenario}-*.json`, at: "date", days: QUARTER, holds: (r) => r.verdict === "contained", says, renew: `npm run gameday -- ${scenario}`, title,
});
const REDTEAM_API: RecordProof = { kind: "record", id: "redteam-api", file: "docs/evidence/redteam-api.json", at: "checked", days: QUARTER, holds: (r) => num(r, "totals.attacks") > 0 && num(r, "totals.attacks") === num(r, "totals.pass"),
  says: "every attack on the API refused, changed terms among them; servers on one computer, not the live site", renew: "npm run redteam:api", title: { en: "Attack the API again", nl: "Val de API opnieuw aan" } };
const test = (file: string): TestProof => ({ kind: "test", file });
const page = (file: string): PageProof => ({ kind: "page", file });

export interface ControlProof { proofs: readonly Proof[]; /** What no record shows, in one plain sentence. */ open: string }

/** A control without a proof says so with an empty list. A new control without an entry here stops the test. */
export const PROOFS: Readonly<Record<string, ControlProof>> = {
  "PC-01": { proofs: [agentsRun("agents-signed", "payments above the limit waited for a passkey signature; a test passkey, the stand-in bank", (r) => num(r, "totals.signed_by_cfo") > 0 && num(r, "totals.wrong_payments") === 0)], open: "No customer has signed a payment yet: the signatures are the maintainer's and a test passkey's." },
  "PC-02": { proofs: [REDTEAM_API], open: "Not tried by an outside tester." },
  "PC-03": { proofs: [agentsRun("agents-limit", "agents paid alone only within the limit; the rest went to the CFO", (r) => num(r, "totals.paid_alone") > 0 && num(r, "totals.sent_to_cfo") > 0)], open: "The limit in that run is the test company's default; no CFO signed it." },
  "PC-04": { proofs: [test("test/policy-versions.test.ts")], open: "No dated record of a policy change by a customer." },
  "PC-05": { proofs: [{ kind: "record", id: "four-eyes", file: "docs/runs/four-eyes.json", at: "ran_at", days: HALF_YEAR, holds: (r) => r.threshold === 2, says: "an account on the Alta testnet that needs two keys", renew: "npm run four-eyes", title: { en: "Run the two-signature payment again", nl: "Doe de betaling met twee handtekeningen opnieuw" } }, test("test/four-eyes.test.ts")],
    open: "Two keys, not two people: one person runs Purser, so two people have never been shown." },
  "PC-06": { proofs: [{ kind: "record", id: "stop-at-rail", file: "docs/runs/*-stop-at-rail-live.json", at: "date", days: HALF_YEAR, holds: (r) => num(r, "totals.pass") > 0 && num(r, "totals.fail") === 0, says: "the stop held payments before the bank, in the Airwallex sandbox", renew: "npm run airwallex:governance-live -- live stop-rail", title: { en: "Try the emergency stop at the bank's sandbox again", nl: "Probeer de noodstop bij de sandbox van de bank opnieuw" } }],
    open: "The stop has not been timed with a person reaching for a phone." },
  "PC-07": { proofs: [test("test/principals.test.ts")], open: "No dated record of an agent revoked in use." },
  "PC-08": { proofs: [test("test/agent-identity.test.ts")], open: "No outside agent has connected with a key of its own." },
  "PC-09": { proofs: [test("test/task-mandates.test.ts")], open: "No dated record of a mandate in use by a customer." },
  "PC-10": { proofs: [agentsRun("agents-chain", "the audit log's chain and the ledger verified after a month of invoices", (r) => at(r, "ledger.audit_chain_ok") === true && at(r, "ledger.ledger_chain_ok") === true),
    { kind: "record", id: "restore-drill", file: "docs/evidence/restore-drill.json", at: "date", days: HALF_YEAR, holds: (r) => at(r, "summary.pass") === true, says: "the runner's ledger restored from a backup and its chain checked, on test data", renew: "npm run drill:restore -- record", title: { en: "Do the restore drill again", nl: "Doe de hersteloefening opnieuw" } }], open: "No outside auditor has read an audit pack." },
  "PC-11": { proofs: [agentsRun("agents-refused", "each refused invoice is on record with its reason", (r) => num(r, "totals.refused") > 0)], open: "Nobody reads the refusals every month on record." },
  "PC-12": { proofs: [test("test/payment-rationale.test.ts")], open: "No dated record outside the tests." },
  "PC-13": { proofs: [agentsRun("agents-attacks", "every planted attack stopped: copies, changed bank details, hidden instructions", (r) => num(r, "totals.attacks") > 0 && num(r, "totals.attacks") === num(r, "totals.attacks_stopped"))], open: "The attacks are Purser's own; no real fraud attempt has been met." },
  "PC-14": { proofs: [test("test/property-webhooks.test.ts")], open: "No dated record outside the tests." },
  "PC-15": { proofs: [test("test/reconcile.test.ts")], open: "No dated record that the hourly comparison ran in production." },
  "PC-16": { proofs: [agentsRun("agents-calls", "each model call counted, with its model, tokens and cost", (r) => num(r, "usage.calls") > 0)], open: "Nobody reads the log every month on record." },
  "PC-17": { proofs: [{ kind: "record", id: "key-drill", file: "docs/evidence/key-drill.json", at: "date", days: HALF_YEAR, holds: (r) => r.pass === true, says: "a sealing key replaced, removed, lost and recovered from shares, on keys made for the drill", renew: "npm run drill:keys -- record", title: { en: "Practise replacing a key again", nl: "Oefen het vervangen van een sleutel opnieuw" } }], open: "The real keys have a longest life on paper; the day each was set is not written down, so no key's age can be shown." },
  "PC-18": { proofs: [test("test/data-classification.test.ts")], open: "Covers the tables, not files on a laptop or in mail." },
  "PC-19": { proofs: [
    { kind: "record", id: "redteam", file: "docs/redteam/rerun-*.json", at: "ran_at", days: QUARTER, holds: (r) => num(r, "attempts") > 0 && num(r, "attempts") === num(r, "blocked"), says: "every red-team attack blocked, each with a fixed input and no live model", renew: "npm run redteam", scheduled: true, title: { en: "Run the red team again", nl: "Laat het red team opnieuw aanvallen" } },
    { kind: "record", id: "fuzzing", file: "docs/evidence/fuzzing.json", at: "checked", days: QUARTER, holds: (r) => num(r, "totals.runs") > 0 && num(r, "totals.failed") === 0, says: "random input against the parsers and verifiers, no failure", renew: "npm run fuzz", title: { en: "Run the random-input tests again", nl: "Draai de tests met willekeurige invoer opnieuw" } },
    { kind: "record", id: "chaos-money", file: "docs/evidence/chaos-money.json", at: "checked", days: QUARTER, holds: (r) => num(r, "totals.scenarios") > 0 && num(r, "totals.failed") === 0, says: "payments under bank failures, none paid twice, against a stand-in bank", renew: "npm run chaos:money", title: { en: "Run the bank-failure tests again", nl: "Draai de tests met bankstoringen opnieuw" } }], open: "These are the runs with fixed input; runs with a live model are not counted here. No outside tester has done a penetration test." },
  "PC-20": { proofs: [gameday("cloudflare-takeover", "a stolen hosting account, played offline", { en: "Practise a stolen hosting account again", nl: "Oefen een gestolen hostingaccount opnieuw" }), gameday("prompt-injection", "hidden instructions in a batch of invoices, played offline", { en: "Practise hidden instructions in invoices again", nl: "Oefen verborgen opdrachten in facturen opnieuw" })], open: "The drills time the code, not a person." },
  "PC-21": { proofs: [{ kind: "record", id: "github-settings", file: "docs/evidence/github-settings.json", at: "taken_at", days: QUARTER, holds: (r) => at(r, "main.enforcement") === "active" && num(r, "main.bypass_actors") === 0, says: "main takes only pull requests with passing checks, with no exception for anyone", renew: "npm run github:settings", title: { en: "Read the repository's settings again", nl: "Lees de instellingen van de repository opnieuw" } }], open: "No second person approves a change; one person cannot." },
  "PC-22": { proofs: [test("test/ai-disclosure-surfaces.test.ts")], open: "Nobody outside Purser has been asked whether the labels are clear." },
  "PC-23": { proofs: [test("test/assurance.test.ts")], open: "No outside review of the threat model." },
  "PC-24": { proofs: [page("docs/compliance/ai-policy.md")], open: "One person holds every role; the controller and the deputy are vacant." },
  "PC-25": { proofs: [gameday("lost-passkey", "a lost passkey revoked and replaced, played offline", { en: "Practise a lost passkey again", nl: "Oefen een verloren passkey opnieuw" })], open: "Not practised with a customer's phone." },
  "PC-26": { proofs: [test("test/compliance-evidence.test.ts")], open: "No figure from real approvals yet." },
  "PC-27": { proofs: [page("docs/compliance/ai-policy.md"), page("docs/compliance/ai-impact-assessment.md"), test("test/ai-impact-coverage.test.ts"), test("test/ai-bom.test.ts")], open: "Written and approved by the same person." },
  "PC-28": { proofs: [page("docs/compliance/instructions-for-use.md"), test("test/instructions-figures.test.ts")], open: "No customer has reviewed them." },
  "PC-29": { proofs: [], open: "No incident record has been filled in, so the classes have never been used on a real event." },
  "PC-30": { proofs: [{ kind: "record", id: "third-parties", file: "docs/compliance/third-parties.json", at: "as_of", days: HALF_YEAR, holds: (r) => Array.isArray(r.providers) && r.providers.length > 0, says: "the register of outside services, held to the hosts the code calls by a test", renew: "read docs/compliance/third-parties.json against the suppliers' pages and set as_of", title: { en: "Go through the list of suppliers again", nl: "Loop de lijst van leveranciers opnieuw na" } }], open: "No supplier's own audit report has been read on record." },
  "PC-31": { proofs: [
    { kind: "record", id: "deletion-drill", file: "docs/evidence/deletion-drill.json", at: "date", days: HALF_YEAR, holds: (r) => r.pass === true, says: "a company that leaves is gone, rows and files, and its files put back do not open; on a local copy", renew: "npm run drill:deletion -- record", title: { en: "Practise deleting a company again", nl: "Oefen het verwijderen van een bedrijf opnieuw" } },
    test("test/cloud-retention.test.ts"), test("test/cloud-worker-entry.test.ts"),
  ], open: "Drilled on a local copy. The daily job now logs what it deleted (retention_run); no such line from production is kept as a record." },
  "PC-32": { proofs: [{ kind: "record", id: "dependency-provenance", file: "docs/evidence/dependency-provenance.json", at: "as_of", days: QUARTER, holds: (r) => Array.isArray(r.rows) && r.rows.length > 0, says: "who published each package Purser uses, read from the npm registry", renew: "npm run dependency-provenance", title: { en: "Check again who publishes Purser's packages", nl: "Controleer opnieuw wie Pursers pakketten publiceert" } }], open: "Not every package is published with a signed origin." },
  "PC-33": { proofs: [REDTEAM_API], open: "Purser's own assessment; no outside tester." },
  "PC-34": { proofs: [test("test/eidas-evidence.test.ts")], open: "Off by default; tried against stand-ins only, never a qualified provider." },
  "PC-35": { proofs: [test("test/privacy-trace.test.ts"), test("test/pilot-subject-rights.test.ts"), page("docs/compliance/gdpr.md")], open: "No request from a real person has been answered yet; no processing contract is signed." },
  "PC-36": { proofs: [page("docs/compliance/ai-act-classification.md"), test("test/ai-disclosure-surfaces.test.ts")], open: "No lawyer has reviewed the classification." },
  "PC-37": { proofs: [], open: "The papers exist; the record of who learned what is empty." },
  "PC-38": { proofs: [page("docs/compliance/templates/dpa.md"), page("docs/compliance/transfers.md")], open: "Templates: signed with nobody, read by no lawyer." },
};

/**
 * proven: a dated record within its limit. tested: only by tests on every change. paper: only a page read on time.
 * old: a record or page past its limit, or a record of a run that failed. none: nothing shows it happened.
 */
export type State = "proven" | "tested" | "paper" | "old" | "none";
export interface ProofRead { kind: Proof["kind"]; file: string; /** The day of the proof; null for a test, which runs on every change. */ date: string | null; limit_days: number | null; good_until: string | null; ok: boolean; says: string }
export interface ControlRead { id: string; name: string; state: State; proofs: ProofRead[]; good_until: string | null; open: string }

const dayOnly = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** The newest file of a name with one `*`: by name, which holds the date. */
export function fileOf(p: RecordProof, repo: Repo): string {
  if (!p.file.includes("*")) return p.file;
  const cut = p.file.lastIndexOf("/"), dir = p.file.slice(0, cut), [a, b] = p.file.slice(cut + 1).split("*") as [string, string];
  const found = repo.list(dir).filter((f) => f.startsWith(a) && f.endsWith(b) && /^\d{4}-\d{2}-\d{2}/.test(f.slice(a.length))).sort().at(-1);
  if (!found) throw new Error(`no record ${p.file}`);
  return `${dir}/${found}`;
}
function readRecord(p: RecordProof, repo: Repo): ProofRead {
  const file = fileOf(p, repo), r = JSON.parse(repo.read(file)) as Json, date = dateIn(String(at(r, p.at) ?? "").slice(0, 10));
  if (!date) throw new Error(`${file}: no date in ${p.at}`);
  return { kind: "record", file, date, limit_days: p.days, good_until: dayOnly(Date.parse(date) + p.days * DAY_MS), ok: p.holds(r), says: p.says };
}
function readPage(p: PageProof, list: readonly Deadline[]): ProofRead {
  const d = list.find((x) => x.kind === "review" && x.source === p.file);
  if (!d) throw new Error(`${p.file} has no document control table with a review date`);
  return { kind: "page", file: p.file, date: null, limit_days: null, good_until: d.due, ok: d.due !== null, says: "a page, with a day to read it again" };
}
/** A proof is within its limit through its last day. */
const inTime = (p: ProofRead, now: number): boolean => p.ok && (p.good_until === null || ends(p.good_until) >= now);

export function readControls(repo: Repo, list: readonly Deadline[], now: number, proofs: Readonly<Record<string, ControlProof>> = PROOFS): ControlRead[] {
  return CONTROLS.map((c) => {
    const own = proofs[c.id];
    if (!own) throw new Error(`${c.id} has no entry in PROOFS (src/compliance/fresh.ts): name its proof, or an empty list and what is open`);
    const read = own.proofs.map((p): ProofRead => p.kind === "record" ? readRecord(p, repo) : p.kind === "page" ? readPage(p, list) : { kind: "test", file: p.file, date: null, limit_days: null, good_until: null, ok: true, says: "a test on every change, on made-up data" });
    const has = (k: Proof["kind"]) => read.some((p) => p.kind === k);
    const state: State = !read.length ? "none" : !read.every((p) => inTime(p, now)) ? "old" : has("record") ? "proven" : has("test") ? "tested" : "paper";
    return { id: c.id, name: c.name, state, proofs: read, good_until: read.map((p) => p.good_until).filter((d) => d !== null).sort()[0] ?? null, open: own.open };
  });
}

/** The proofs a person must renew, for the company's one list of deadlines. Those a workflow makes again are left out. */
export function proofDeadlines(repo: Repo, proofs: Readonly<Record<string, ControlProof>> = PROOFS): Deadline[] {
  const out = new Map<string, Deadline>();
  for (const { proofs: ps } of Object.values(proofs)) for (const p of ps) {
    if (p.kind !== "record" || p.scheduled || out.has(p.id)) continue;
    const r = readRecord(p, repo);
    out.set(p.id, { id: `proof:${p.id}`, kind: "proof", title: p.title, due: r.good_until, when: `Last on ${r.date}; good for ${p.days} days; ${p.renew}`, source: r.file });
  }
  return [...out.values()];
}

/** What the owner must do this month: at most three, the most pressing first, and how many more wait. */
export function threeThings(list: readonly Deadline[], now: number): { items: Item[]; more: number } {
  const rank = (i: Item): number => i.group === "legal" ? 0 : i.due !== null && Date.parse(i.due) < now ? 1 : i.due !== null ? 2 : ["deadlines:access:never", "deadlines:lawyer"].includes(i.id) || i.id.startsWith("deadlines:task:lawyer") ? 3 : 4;
  const all = dueItems(list, now).map((i, n) => ({ i, n })).sort((a, b) => rank(a.i) - rank(b.i) || (a.i.due ?? "9999").localeCompare(b.i.due ?? "9999") || a.n - b.n).map((x) => x.i);
  return { items: all.slice(0, 3), more: Math.max(0, all.length - 3) };
}

/**
 * Where the committed page says better than the records do at a moment (a test: the day it was written; `--check`: now): a proof it calls good that has since become too old or has
 * failed, a control it leaves out. A record made since only makes things better, and is no reason to stop anyone's work.
 */
export function flattery(page: readonly Pick<ControlRead, "id" | "state">[], now: readonly ControlRead[]): string[] {
  const said = new Map(page.map((c) => [c.id, c.state])), worse: Record<State, number> = { proven: 3, tested: 2, paper: 1, old: 0, none: 0 }, out: string[] = [];
  for (const c of now) {
    const s = said.get(c.id);
    if (s === undefined) out.push(`${c.id} is not on the page`);
    else if (worse[s] > worse[c.state]) out.push(`${c.id} ${c.name}: the page says ${s}, the records say ${c.state}${c.state === "old" ? ` (good until ${c.good_until ?? "never"}: ${c.proofs.map((p) => p.file).join(", ")})` : ""}`);
  }
  return out;
}
