// The evidence wall's figures (src/redesign/evidenceWall.ts renders them on /proof), each read from a committed record
// now. npm run evidence:wall writes them to docs/evidence/evidence-wall.json; test/evidence-wall.test.ts holds that file
// to this. The /try walks' figures add up every recorded series (./liveTry.ts), so a later recording is picked up by
// running the script again.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { liveTryRecords, liveTryTotals, type LiveTryRecord } from "./liveTry.js";
import { metalStory, REPO_BLOB } from "./metalStory.js";
import { agentRun, LONG_RUN_FILE, LONG_RUN_LOG, longRun, longRunRecord, payments } from "./run.js";
import { METAL_TX_LIST } from "./partners.js";
import { proofFacts } from "./proof.js";
import { latestVerificationReport } from "./proofRuns.js";
import { centHolds, centRecord } from "./cardCent.js";
import { ownersRun, ownersSteps } from "./metalOnchain.js";
import { VIC3_RUN_FILE, vic3Run, vic3Summary } from "./vic3Run.js";
import { WORST_CASE, WORST_CASE_DOC, worstOf } from "../evals/worstCase.js";
import { CI_RUNS_URL, ciJobs } from "./ciChecks.js";
import { NOT_IN_BAND } from "./scale.js";
import { soakHashReadbacks, soakTotals, soaks } from "../airwallex/soakRecords.js";
import type { EvidenceWall, WallGroup, WallTile } from "./evidenceWall.js";
import { verifyInclusion, type ProofStep } from "../anchor/merkle.js";
import { t0CloseFacts } from "./t0CloseTile.js";
import { T0_JOURNAL_RECORD, t0Journal } from "./t0Page.js";
import { T0_READBACK_FILE } from "../accounting/t0Readback.js";
import { newestDate } from "../proof/recordDate.js";
import { heldOutLine } from "./heldOutWords.js";
import { newestRerun } from "./redTeamRecord.js";
import { mutation, zeroTrustTotals } from "./securityEvidence.js";

const ROOT = new URL("../../", import.meta.url);
const has = (p: string) => existsSync(new URL(p, ROOT));
type J = Record<string, unknown>;
const json = (p: string): J | null => { try { return JSON.parse(readFileSync(new URL(p, ROOT), "utf8")) as J; } catch { return null; } };
const blob = (p: string) => `${REPO_BLOB}${p}`;
const fmt = (n: number) => n.toLocaleString("en-GB");
const secs = (ms: number | null) => (ms === null ? "" : `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`);
/** "19 and 20 Nov", "19 Nov": the days of several records, in order. */
const joinDays = (days: readonly string[]) => {
  const and = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");
  const mon = days.map((d) => d.split(" ")[1]);
  return days.length > 1 && mon.every((m) => m === mon[0]) ? `${and(days.map((d) => d.split(" ")[0]!))} ${mon[0]}` : and(days);
};
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

/** The recorded /try walks, all series together (src/redesign/liveTry.ts), and the link each figure takes. */
function walks(records: LiveTryRecord[]) {
  const t = liveTryTotals(records);
  if (!t || !t.runs) return null;
  const last = records[records.length - 1]!;
  // One series: its run log; several: the newest series' summary.json (review, 21 Nov: a record, never the folder of
  // runs), every series' summary in data-rec.
  const href = records.length === 1 ? blob(last.log ?? last.summary) : blob(last.summary);
  const rec = records.map((r) => r.summary).join(" ");
  const when = t.days.length === 1 ? day(`${t.days[0]}T12:00:00Z`) : `${day(`${t.days[0]}T12:00:00Z`)} to ${day(`${t.days.at(-1)}T12:00:00Z`)}`;
  return { t, href, rec, when, records };
}

/**
 * A count as the site writes one (src/redesign/ui.ts countOf): "16" when every one (2 Dec: no "All 16" headline; the
 * label says what each counts), "Both", or "37 of 39"; never "16/16".
 */
const whole = (n: number, of: number) => (n !== of ? `${fmt(n)} of ${fmt(of)}` : of === 2 ? "Both" : fmt(of));
/** The same count in a sentence: "all 48", "both", or "37 of 39". */
const wholeWords = (n: number, of: number) => (n !== of ? `${fmt(n)} of ${fmt(of)}` : of === 2 ? "both" : `all ${fmt(of)}`);
/** A tile's figure from a count of a whole, and `whole: true` when every one (its chip green, its ring closed). */
const wholeFig = (n: number, of: number): { fig: string; whole?: true } => (n === of ? { fig: whole(n, of), whole: true } : { fig: whole(n, of) });
/**
 * The walks that never reached a step, said beside its count (review, 21 Nov): a step's count is over the walks that
 * tried it, so "66 of 67 one-cent changes refused" no longer reads as if one changed cent got through when a walk
 * stopped before that step.
 */
const stoppedBefore = (tried: number, runs: number) => (tried < runs ? ` ${runs - tried === 1 ? "1 walk" : `${fmt(runs - tried)} walks`} stopped before that step.` : "");

function rails(w: ReturnType<typeof walks>): WallTile[] {
  const out: WallTile[] = [];
  if (w && w.t.transfers) out.push({ key: "try-transfers", ...wholeFig(w.t.paid, w.t.transfers), label: "Airwallex sandbox transfers PAID from the public /try", note: `${w.t.runs} walks as a visitor, ${w.when}; PAID by the sandbox's simulation.`, tag: "sandbox", tone: "awx", href: w.href, rec: w.rec });
  const BL = "docs/runs/2026-11-19-airwallex-bills.json";
  const bl = json(BL) as { bills?: { bill_id?: string | null; external_id_matches_signed?: boolean; created?: { read_back?: string } | null; paid?: { status?: string; read_back?: string } | null }[]; audit?: { ts: string }[] } | null;
  const bills = (bl?.bills ?? []).filter((b) => b.bill_id);
  if (bills.length && bills.every((b) => b.created?.read_back === "agrees" && b.paid?.read_back === "agrees")) {
    const paid = bills.filter((b) => b.paid?.status === "PAID" && b.external_id_matches_signed).length;
    out.push({ key: "spend-bills", ...wholeFig(paid, bills.length), label: "paid invoices made bills in Airwallex Spend", note: `The signed hash as external_id, read back exactly; transfers PAID by the sandbox's simulation, ${day(bl!.audit![0]!.ts)}.`, tag: "sandbox", tone: "awx", href: blob("docs/runs/2026-11-19-airwallex-bills.md"), rec: BL });
  }
  // The soaks (19 and 20 Nov so far): each figure the sum of the same field in every soak record, all of them in data-rec.
  const sk = soakTotals(), skAll = soaks();
  if (sk.created) {
    const days = skAll.map((x) => day(x.rec.started_at)), on = joinDays(days), last = skAll.at(-1)!;
    out.push({ key: "soak-paid", ...wholeFig(sk.readbackMatches, sk.created), label: "soak payments PAID, signed hash read back", note: `Each read back from Airwallex as signed: hash, amount, payee, reference; PAID by the sandbox's simulation; ${skAll.length === 1 ? "the soak of" : `${skAll.length} soaks,`} ${on}.`, tag: "sandbox", tone: "awx", href: blob(last.log), rec: sk.files.join(" ") });
    if (sk.fx.planned) out.push({ key: "soak-fx", ...wholeFig(sk.fx.readbackMatches, sk.fx.planned), label: "FX conversions booked and read back", note: `In the ${skAll.length === 1 ? "soak" : "soaks"} of ${on}, each before the payment it funded.`, tag: "sandbox", tone: "awx", href: blob(last.log), rec: sk.files.join(" ") });
  }
  const facts = proofFacts(agentRun());
  const hash = facts.find((f) => f.key === "awx" && f.icon === "lock");
  // 20 Nov (owner: one hash looked thin): every signed hash the soaks read back from Airwallex's transfer, counted over
  // all soak records; the main run's single hash (its own readback record) stays in the note and the records.
  const sh = soakHashReadbacks(skAll);
  if (sh.created) {
    out.push({ key: "approval-hash", ...wholeFig(sh.matched, sh.created), label: "signed hashes in Airwallex's transfer records", note: `Each transfer's approval_sha256, read back from Airwallex, is the hash of the terms signed for it (a virtual test passkey); ${skAll.length === 1 ? "the soak of" : `${skAll.length} soaks,`} ${joinDays(skAll.map((x) => day(x.rec.started_at)))}.${hash ? ` The main run's, signed by the CFO: ${hash.fig}` : ""}`, tag: "sandbox", tone: "awx", href: blob(skAll.at(-1)!.log), rec: [...sh.files, ...(hash?.rec ? [hash.rec] : [])].join(" ") });
  } else if (hash) out.push({ key: "approval-hash", fig: hash.fig, label: "signed hash in Airwallex's transfer record", note: "Its approval_sha256 is the hash of the terms the CFO signed.", tag: "sandbox", tone: "awx", href: hash.href, rec: hash.rec ?? "" });
  const held = facts.find((f) => f.key === "awx" && f.icon === "landmark");
  if (held) out.push({ key: "two-locks", fig: held.fig, label: "held by Airwallex until a person approved", note: `${held.text.replace(/\.$/, "")}; a test passkey signed in Purser, settlement simulated.`, tag: "sandbox", tone: "awx", href: held.href, rec: held.rec ?? "" });
  // 20 Nov (owner: the main run's figures are the oldest): the long run of 20 Nov, the main run's world and order and an
  // hour more (./run.ts longRun), read as the main run's are, under its own day and name; the main run's stay in the
  // notes and the records. Without the long run's record, the main run's as before.
  const alta = facts.find((f) => f.key === "metal"), main = agentRun(), mainDay = day(main.record.recorded_at);
  const long = longRunRecord(), lm = long ? metalStory(long) : null, lp = long ? payments(long) : null;
  const mainPay = payments(main.record);
  if (long && lm?.refusal?.proof.href && lm.refusal.code === "mandate_cap_exceeded") out.push({ key: "alta-refusal", fig: `#${lm.refusal.seq}`, label: "refused on chain by Alta, over the mandate", note: `As recorded on Alta's testnet; the ${day(long.recorded_at)} long run, a test world.${alta ? ` The main run of ${mainDay}: ${alta.fig}.` : ""}`, tag: "testnet", tone: "metal", href: lm.refusal.proof.href, rec: [LONG_RUN_FILE, LONG_RUN_LOG, ...(alta?.rec ? [alta.rec] : [])].join(" ") });
  else if (alta) out.push({ key: "alta-refusal", fig: alta.fig, label: "refused on chain by Alta, over the mandate", note: `As recorded on Alta's testnet; the main run, ${mainDay}.`, tag: "testnet", tone: "metal", href: alta.href, rec: alta.rec ?? "" });
  if (long && lp?.sums && lp.onChain && lm?.payments.account.href) out.push({ key: "alta-payments", fig: String(lp.onChain), label: `payments on Alta, each its own transaction (${day(long.recorded_at)} long run)`, note: `The ${day(long.recorded_at)} long run, a test world: ${lp.metalParts}, every one inside the agents' mandates, as recorded.${mainPay.sums && mainPay.onChain ? ` The main run of ${mainDay}: ${mainPay.onChain}.` : ""}`, tag: "testnet", tone: "metal", href: lm.payments.account.href, rec: [LONG_RUN_FILE, LONG_RUN_LOG, ...(mainPay.sums && mainPay.onChain ? [main.file] : [])].join(" ") });
  else if (mainPay.sums && mainPay.onChain) out.push({ key: "alta-payments", fig: String(mainPay.onChain), label: `payments on Alta, each its own transaction (main run, ${mainDay})`, note: `The main run, ${mainDay}: every one inside the agents' mandates, as recorded.`, tag: "testnet", tone: "metal", href: blob(METAL_TX_LIST), rec: main.file });
  const v = vic3Run();
  if (v) {
    const s = vic3Summary(v), fid = s.paidFaceId[0]?.request;
    if (fid) out.push({ key: "visa-airi", fig: `${fid.currency} ${fid.amount}`, label: `paid via Airi after Face ID: ${wholeWords(s.paid, s.of)} purchases`, note: `Visa Intelligent Commerce via Airwallex's Airi, a test card, ${s.date}.`, tag: "sandbox", tone: "awx", href: "visa", rec: VIC3_RUN_FILE });
  }
  const AS = ["docs/runs/2026-11-19-alta-series.json", "docs/runs/2026-11-19-alta-series-finish.json"].filter(has);
  if (AS.length) {
    const steps = AS.flatMap((f) => ((json(f) as { steps?: { kind: string; outcome: string; event?: string; reason?: string; amount?: string }[] } | null)?.steps ?? []));
    // An "over-mandate" step the chain paid was planned wrong (the budget was not yet spent: the record marks it
    // UNEXPECTED, the run log explains); it was inside the mandate, so it is not counted as an attempt outside it.
    const paid = steps.filter((x) => x.event === "MandatePayment"), refused = steps.filter((x) => x.outcome === "refused on chain");
    const misplanned = steps.filter((x) => x.kind === "over-mandate" && x.event === "MandatePayment");
    const tried = steps.filter((x) => x.kind === "over-mandate" && x.event !== "MandatePayment");
    const total = (paid.reduce((n, x) => n + Math.round(Number(x.amount) * 100), 0) / 100).toFixed(2);
    const ran = (json(AS[0]!) as { ran_at?: string } | null)?.ran_at;
    if (refused.length) out.push({ key: "alta-series-refused", ...wholeFig(refused.length, tried.length), label: "over-mandate attempts refused on chain", note: `${refused.map((x) => x.reason).join(", ")}: each a transaction of its own, 0.00 moved; ${ran ? day(ran) : ""}.${misplanned.length ? ` One more step planned as over the budget was within it (the plan's error, said in the run log) and was paid.` : ""}`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-alta-series.md"), rec: AS.join(" ") });
    if (paid.length) out.push({ key: "alta-series-paid", fig: String(paid.length), label: "payments inside an agent's mandate on Alta", note: `${total} test USD in all, each its own transaction; ${ran ? day(ran) : ""}.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-alta-series.md"), rec: AS.join(" ") });
  }
  // 20 Nov: the refusals the 19 Nov series did not send (src/cli/altaRefusals.ts). Off /proof (its words are at their
  // budget); in the wall file, the Alta page's strip and llms.txt.
  const AR = "docs/runs/2026-11-20-alta-refusals.json";
  const ar = json(AR) as { ran_at?: string; summary?: { refusals_sent: number; refused_on_chain: number; refused_before_sending: number; reasons: string[]; unexpected: number } } | null;
  if (ar?.summary?.refusals_sent && !ar.summary.unexpected) {
    const m = ar.summary;
    out.push({ offProof: true, key: "alta-refusals", ...wholeFig(m.refused_on_chain, m.refusals_sent), label: "mandate refusals on chain: over the count, revoked, not started, expired", note: `${m.reasons.join(", ")}: each a transaction of its own, 0.00 moved${ar.ran_at ? `; ${day(ar.ran_at)}` : ""}.${m.refused_before_sending ? " A payment signed by another key was stopped by the CLI before sending, not by the chain." : ""}`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-20-alta-refusals.md"), rec: AR });
  }
  // 19 Nov: the day's signed Airwallex payments as one Merkle tree, its root in one Alta transaction (src/anchor/merkle.ts).
  const AM = "docs/runs/2026-11-19-alta-merkle.json";
  const am = json(AM) as { leaves?: number; root?: string; anchored_at?: string; read_back?: { matches: boolean }; payments?: { approval_sha256: string; proof: ProofStep[]; airwallex_sha256_matches: boolean }[] } | null;
  if (am?.leaves && am.root && am.read_back?.matches && am.payments) {
    const proven = am.payments.filter((p) => p.airwallex_sha256_matches && verifyInclusion(p.approval_sha256, p.proof, am.root!)).length;
    out.push({ key: "alta-merkle", ...wholeFig(proven, am.leaves), label: "signed Airwallex payments in one Alta transaction, each with a proof", note: `One Merkle root on chain; each proof checks offline${am.anchored_at ? `; ${day(am.anchored_at)}` : ""}.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-alta-merkle.md"), rec: AM });
  }
  const LF = "docs/runs/2026-11-17-airwallex-late-failure.json";
  const lf = json(LF) as { transfers?: { status?: string; failure_type?: string | null }[]; audit?: { ts: string; event?: string; payload?: { asked?: string; event?: string } }[]; calls?: { by_endpoint?: { endpoint: string; calls: number }[] } } | null;
  const created = lf?.calls?.by_endpoint?.find((e) => e.endpoint === "POST /transfers/create")?.calls;
  // What Airwallex read back, not what the simulation was asked for (outside audit, 22 November: the tile said FAILED;
  // the sandbox was asked for FAILED, and a GET of each transfer read it back CANCELLED, payout.transfer.cancelled).
  const readBack = [...new Set((lf?.transfers ?? []).map((t) => t.status))];
  const asked = [...new Set((lf?.audit ?? []).filter((a) => a.event === "late_failure.fail_accepted").map((a) => a.payload?.asked))].filter(Boolean);
  const awxEvent = [...new Set((lf?.audit ?? []).filter((a) => a.event === "late_failure.webhook_stand_in").map((a) => a.payload?.event))].filter(Boolean);
  const why = [...new Set((lf?.transfers ?? []).map((t) => t.failure_type))].filter(Boolean);
  if (lf?.transfers?.length && created === lf.transfers.length && readBack.length === 1 && readBack[0]) {
    out.push({ key: "late-failure", ...wholeFig(lf.transfers.length, lf.transfers.length), label: `PAID, then ${readBack[0]} (simulated late failure): back to a person`, note: `Airwallex read each back ${readBack[0]}${awxEvent.length ? ` (${[...awxEvent, ...why].join(", ")})` : ""}${asked.length ? ` after the sandbox's simulation was asked for ${asked.join(" or ")}` : ""}${lf.audit?.[0] ? `, ${day(lf.audit[0].ts)}` : ""}.`, tag: "sandbox", tone: "awx", href: blob(LF), rec: LF });
  }
  const COV = "docs/evidence/airwallex-api-coverage.json";
  const cov = json(COV) as { totals?: { endpoints: number; live: number } } | null;
  if (cov?.totals?.live) out.push({ key: "awx-endpoints", fig: String(cov.totals.live), label: `Airwallex endpoints live, of ${cov.totals.endpoints}`, note: "Each with the first record that holds a call to it.", tag: "sandbox", tone: "awx", href: blob("docs/evidence/airwallex-api-coverage.md"), rec: COV });
  // Airwallex, deeper (19 Nov; src/proof/awxDeepLive.ts): the wallet statement, the seller side, a payment withdrawn.
  // The last two are off /proof (its words in sight are at their budget, test/proof-first.test.ts): for the Airwallex
  // partner page's strip, and in the wall file, the README and llms.txt.
  type Deep = { ran_at?: string; facts?: { statement?: { window?: { from: string; to: string }; checked: number; agree: number; lines: number; continuity: { links: number; breaks: unknown[] } } | null; receivable?: { invoice: { invoice_no: string; amount_cents: number; currency: string }; matched: { outcome: string } | null; link: { active_after: boolean | null } | null } | null; revoke?: { before: string | null; after: string | null; validated: boolean } | null } };
  const DEEP = ["docs/runs/2026-11-19-airwallex-deep.json", "docs/runs/2026-11-19-airwallex-deep-3.json"] as const;
  const d1 = json(DEEP[0]) as Deep | null, d3 = json(DEEP[1]) as Deep | null;
  const st = d3?.facts?.statement;
  if (st?.checked) out.push({ key: "awx-statement", ...wholeFig(st.agree, st.checked), label: "soak payouts and FX legs on Airwallex's statement, to the cent", note: `Balance history${st.window?.from ? ` of the ${day(st.window.from.replace(/\+0000$/, "Z"))} soak` : ""}; ${wholeWords(st.continuity.links - st.continuity.breaks.length, st.continuity.links)} links add up${d3?.ran_at ? `; ${day(d3.ran_at)}` : ""}.`, tag: "sandbox", tone: "awx", href: blob("docs/runs/2026-11-19-airwallex-deep-3.md"), rec: DEEP[1] });
  const rv = d1?.facts?.receivable;
  if (rv?.matched?.outcome === "MATCHED" && rv.link?.active_after === false) out.push({ offProof: true, key: "awx-receivable", fig: `${rv.invoice.currency} ${(rv.invoice.amount_cents / 100).toFixed(2)}`, label: "invoice matched from a Global Account's statement; its payment link switched off", note: `Bank transfer by the sandbox's simulation${d1?.ran_at ? `, ${day(d1.ran_at)}` : ""}.`, tag: "sandbox", tone: "awx", href: blob("docs/runs/2026-11-19-airwallex-deep.md"), rec: DEEP[0] });
  const rk = d3?.facts?.revoke;
  if (rk?.validated && rk.before === "SCHEDULED" && rk.after === "CANCELLED") out.push({ offProof: true, key: "awx-revoke", fig: "EUR 1.00", label: "scheduled payment cancelled at Airwallex before its day", note: `Terms checked by Airwallex first; no passkey${d3?.ran_at ? `; ${day(d3.ran_at)}` : ""}.`, tag: "sandbox", tone: "awx", href: blob("docs/runs/2026-11-19-airwallex-deep-3.md"), rec: DEEP[1] });
  // 21 Nov (the owner: /proof organised by the questions a judge asks; T:0 is one of the rails): the newest T:0 record
  // that read anything, the read-back of 14 Nov, run through Purser's close check (./t0CloseTile.ts). The later read of
  // T:0's reports (19 Nov) was refused by T:0 and is said in the note; the figure's day stays the read-back's.
  const t0 = t0CloseFacts();
  if (t0?.check.expected) {
    const T0_BLOCKED = "docs/runs/2026-11-19-t0-reports.json";
    const blocked = (json(T0_BLOCKED) as { read_at?: string; blocked?: { status: number } } | null)?.blocked ? json(T0_BLOCKED) as { read_at?: string; blocked: { status: number } } : null;
    const posted = t0Journal(has(T0_JOURNAL_RECORD) ? readFileSync(new URL(T0_JOURNAL_RECORD, ROOT), "utf8") : null)?.day;
    out.push({ key: "t0-readback", ...wholeFig(t0.check.matched, t0.check.expected), label: t0.check.agrees ? "Purser's journal entries read back from T:0, every account to the cent" : "Purser's journal entries read back from T:0; the close check found differences", note: `T:0's shared sandbox entity, test data: ${posted ? `posted ${posted}, ` : ""}read back ${day(t0.readAt)}, read only.${blocked?.read_at ? ` A later read of T:0's reports, ${day(blocked.read_at)}, was refused by T:0 (HTTP ${blocked.blocked.status}); nothing read.` : ""}`, tag: "sandbox", tone: "", href: blob(T0_READBACK_FILE.replace(/\.json$/, ".md")), rec: [T0_READBACK_FILE, T0_READBACK_FILE.replace(/\.json$/, ".md"), ...(posted ? [T0_JOURNAL_RECORD] : []), ...(blocked ? [T0_BLOCKED] : [])].join(" "), asOf: t0.readAt.slice(0, 10) });
  }
  return out;
}

function forged(w: ReturnType<typeof walks>): WallTile[] {
  const out: WallTile[] = [];
  const TM = "docs/evidence/tamper-matrix.json";
  const tm = json(TM) as { totals?: { artifacts: number; originalsValid: number; tried: number; refused: number; accepted: number } } | null;
  if (tm?.totals?.tried && tm.totals.accepted === 0 && tm.totals.originalsValid === tm.totals.artifacts) out.push({ key: "tamper-matrix", ...wholeFig(tm.totals.refused, tm.totals.tried), label: "tampered proof copies refused", note: `Every signed value of ${tm.totals.artifacts} proofs changed; the originals verify. Offline.`, tag: "test", tone: "ok", href: blob("docs/evidence/tamper-matrix.md"), rec: TM });
  if (w && w.t.runs) {
    out.push({ key: "try-cent", ...wholeFig(w.t.refused, w.t.centTried), label: w.t.centTried < w.t.runs ? "attempted one-cent changes refused after approval" : "one-cent changes refused after approval", note: `The public /try, ${w.when}; a virtual test passkey signed.${stoppedBefore(w.t.centTried, w.t.runs)}`, tag: "sandbox", tone: "ok", href: w.href, rec: w.rec });
    out.push({ key: "try-hash", ...wholeFig(w.t.approvalsMatching, w.t.signed), label: w.t.signed < w.t.runs ? "signed approvals whose hash Airwallex carries" : "approvals whose hash Airwallex carries", note: `The public /try, ${w.when}.${stoppedBefore(w.t.signed, w.t.runs)}`, tag: "sandbox", tone: "awx", href: w.href, rec: w.rec });
    if (w.t.proofs) out.push({ key: "try-proofs", ...wholeFig(w.t.proofsValid, w.t.proofs), label: "proof files VALID, browser and offline", note: "Downloaded from /try; npm run verify-bundle agrees.", tag: "sandbox", tone: "ok", href: w.href, rec: w.rec });
  }
  // The soaks' one-cent changes, summed over every soak record (the calls in each refusal's window, as each record counts them).
  const skn = soakTotals(), sknAll = soaks();
  if (skn.negatives.planned) {
    const n = skn.negatives, reads = Object.entries(n.reads).map(([e, c]) => `${c} ${e}`).join(", ");
    out.push({ key: "soak-negatives", ...wholeFig(n.refused, n.planned), label: "one-cent changes refused before any create", note: `${n.posts} money-moving calls (${n.creates} creates); ${n.calls} ${n.calls === 1 ? "read" : "reads"} in the refusal windows${reads ? ` (${reads})` : ""}. Soaks, ${joinDays(sknAll.map((x) => day(x.rec.started_at)))}.`, tag: "sandbox", tone: "ok", href: blob(sknAll.at(-1)!.log), rec: skn.files.join(" ") });
  }
  // 20 Nov: the same create sent again under one request_id (src/proof/awxReplay.ts). Off /proof, as above.
  const RP = "docs/runs/2026-11-20-airwallex-replay.json";
  const rp = json(RP) as { ran_at?: string; errors?: string[]; summary?: { cases: number; one_object: number; repeats_sent: number; repeats_refused: number } } | null;
  if (rp?.summary?.repeats_sent && !rp.errors?.length) {
    const m = rp.summary;
    out.push({ offProof: true, key: "awx-replay", ...wholeFig(m.repeats_refused, m.repeats_sent), label: "repeated creates under one request_id refused by Airwallex", note: `Transfers, a conversion and a batch: ${wholeWords(m.one_object, m.cases)} left with one object under their request_id${rp.ran_at ? `; ${day(rp.ran_at)}` : ""}. Two of the answer codes were new to Purser's rail; fixed the same day.`, tag: "sandbox", tone: "awx", href: blob("docs/runs/2026-11-20-airwallex-replay.md"), rec: RP });
  }
  const cent = centRecord();
  if (cent && centHolds(cent.rec)) {
    const b = cent.rec.attempts[1]!;
    out.push({ key: "card-cent", fig: `EUR ${(b.amount_cents / 100).toFixed(2)}`, label: "one cent over an agent's limit: declined", note: `Simulated card charges, ${day(cent.rec.ran_at)}.`, tag: "sandbox", tone: "awx", href: blob(cent.file), rec: cent.file });
  }
  const vr = vic3Run();
  if (vr) {
    const s5 = vic3Summary(vr);
    if (s5.byPurser.length) out.push({ key: "visa-refused", fig: String(s5.byPurser.length), label: "Visa attempts refused by Purser, before Airi", note: `0 calls to Airi or Airwallex for any of them${s5.credentialRefused.length ? `; ${s5.credentialRefused.length} a credential presented again or for another amount` : ""}. A test card, ${s5.date}.`, tag: "sandbox", tone: "ok", href: "visa", rec: VIC3_RUN_FILE });
  }
  const TAP = "docs/runs/2026-11-19-visa-tap-interop.md";
  const tapm = has(TAP) ? /\*\*Result: (\d+) of (\d+) interop cases hold\*\*/.exec(readFileSync(new URL(TAP, ROOT), "utf8")) : null;
  // Off /proof (Max's last round, item 2: TAP is told on /visa only); /visa's TAP section and llms.txt show it.
  if (tapm) out.push({ key: "tap-interop", ...wholeFig(Number(tapm[1]), Number(tapm[2])), label: "TAP cases against Visa's public reference", note: "Our signed agent checkout against Visa's public Trusted Agent Protocol reference, run unchanged at a pinned commit; nothing bought, no money moved. 19 Nov.", tag: "test", tone: "", href: blob(TAP), rec: TAP, offProof: true });
  const owners = ownersRun();
  if (owners) {
    const steps = ownersSteps(owners.rec), changes = steps.filter((x) => x.key === "bind" || x.key === "replace" || x.key === "revoke").length;
    const virtual = owners.rec.owners.some((x) => x.virtual);
    if (changes) out.push({ key: "passkeys-onchain", fig: String(changes), label: "limit changes signed by passkeys on chain", note: `Alta testnet, ${day(owners.rec.ran_at)}: P-256 checked on chain${virtual ? "; one a test key" : ""}.`, tag: "testnet", tone: "metal", href: "alta#faceid-onchain", rec: owners.file });
  }
  return out;
}

function ai(w: ReturnType<typeof walks>): WallTile[] {
  const out: WallTile[] = [];
  // The newest and largest count (owner, 20 Nov: 24 looked low): the long run of 20 Nov, under its own day and name, the
  // main run's 24 kept in the note with its own record. Without the long run's record, the main run's figure as before.
  const claude = proofFacts(agentRun()).find((f) => f.key === "claude"), lr = longRun();
  if (lr?.decisions) {
    const ids = lr.callsWithoutId ? `${lr.callsWithoutId} of them with no request id` : "each with its Anthropic request id";
    out.push({ key: "claude-main", fig: String(lr.byClaude), label: `decisions by Claude in the ${day(lr.recordedAt)} long run`, note: `${lr.fallbacks} ${lr.fallbacks === 1 ? "fallback" : "fallbacks"}; ${lr.calls} Claude calls, ${ids}. A test world: virtual test passkeys, test money.${claude ? ` The main run of 3 Nov: ${claude.fig}.` : ""}`, tag: "sandbox", tone: "claude", href: blob(lr.log), rec: [lr.file, lr.log, ...(claude?.rec ? [claude.rec] : [])].join(" ") });
  } else if (claude) out.push({ key: "claude-main", fig: claude.fig, label: "decisions by Claude in the main run", note: claude.text, tag: "sandbox", tone: "claude", href: claude.href, rec: claude.rec ?? "" });
  const script = worstOf("purser_script"), naive = worstOf("no_rules");
  if (WORST_CASE && script && naive) out.push({ key: "worst-case", fig: `${script.wrong_payments} vs ${naive.wrong_payments}`, label: "wrong payments: always-pay AI vs no rules", note: `${WORST_CASE.cases_per_run} hostile and clean invoices; ${script.paid_past_cfo} paid past the CFO.`, tag: "test", tone: "claude", href: blob(WORST_CASE_DOC), rec: "docs/evals/worst-case-summary.json" });
  // Eval v3 (19 Nov): 100 held-out invoices, the case file committed alone before the run (src/cli/adversarialEval.ts).
  // 19 Nov, fourth round: beside it, the dated re-run on the code after all four rounds of fixes, the second to fourth
  // written against misses of these sets, so not held out. The figure stays the held-out one (the evidence map's
  // "Held-out eval" node shows it); the re-run is said in the note, and the run after the earlier rounds stays linked.
  const V3 = "docs/evals/adversarial-v3.json", V3_RERUN = "docs/evals/adversarial-v3-rerun-2026-11-19.json", V3_AFTER = "docs/evals/adversarial-v3-after.json";
  const v3 = json(V3) as { held_out?: boolean; cases_commit?: string; totals?: Record<"purser_script" | "no_rules", { cases: number; wrong_payments: number; false_holds: number; clean_truths: number }> } | null;
  const v3a = json(V3_RERUN) as { held_out?: boolean; totals?: Record<"purser_script", { wrong_payments: number; false_holds: number }> } | null;
  if (v3?.held_out && v3.totals?.purser_script && v3.totals.no_rules) {
    const p = v3.totals.purser_script, n = v3.totals.no_rules, a = v3a && !v3a.held_out ? v3a.totals?.purser_script : undefined;
    // Off /proof since v10 (20 Nov, the owner: one eval tile on /proof, the newest held-out run): kept on the wall's record.
    out.push({ offProof: true, key: "eval-v3", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices: Purser vs no rules`, note: `Cases committed before the run (commit ${v3.cases_commit}); a script always says pay. ${p.false_holds} false holds of ${p.clean_truths}.${a ? ` Re-run after the 19 Nov fixes written against these misses (not held out): ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}.` : ""} Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v3.md"), rec: a ? `${V3} ${V3_RERUN} ${V3_AFTER}` : V3 });
  }
  // Eval v4 (19 Nov): 100 held-out invoices, its run before the third round of fixes kept as recorded, and beside it the
  // run after that round, written against its misses, so no longer held out (src/cli/adversarialEval.ts).
  const V4 = "docs/evals/adversarial-v4.json", V4_AFTER = "docs/evals/adversarial-v4-after.json", V4_RERUN = "docs/evals/adversarial-v4-rerun-2026-11-19.json";
  type AdvTotals = Record<"purser_script" | "no_rules", { cases: number; wrong_payments: number; false_holds: number; clean_truths: number }>;
  const v4 = json(V4) as { held_out?: boolean; cases_commit?: string; totals?: AdvTotals } | null;
  const v4a = json(V4_AFTER) as { held_out?: boolean; totals?: AdvTotals } | null;
  const v4r = json(V4_RERUN) as { held_out?: boolean; totals?: AdvTotals } | null;
  const r4 = v4r && !v4r.held_out ? v4r.totals?.purser_script : undefined;
  if (v4?.held_out && v4.totals?.purser_script && v4.totals.no_rules && v4a && !v4a.held_out && v4a.totals?.purser_script) {
    const p = v4.totals.purser_script, n = v4.totals.no_rules, a = v4a.totals.purser_script;
    // Off /proof since v10: /proof shows only the newest held-out run (v10).
    out.push({ offProof: true, key: "eval-v4", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v4): Purser vs no rules`, note: `Cases committed before the run (commit ${v4.cases_commit}); a script always says pay. ${p.false_holds} false holds of ${p.clean_truths}. After the fixes written against these misses (no longer held out): ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}.${r4 ? ` Re-run after the fourth round of 19 Nov: ${r4.wrong_payments} wrong payments, ${r4.false_holds} false holds.` : ""} Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v4.md"), rec: r4 ? `${V4} ${V4_AFTER} ${V4_RERUN}` : `${V4} ${V4_AFTER}` });
  }
  // Eval v5 (19 Nov): 100 held-out invoices written after the third round of fixes, committed alone with their
  // pre-registration before the run (src/cli/adversarialEval.ts). Its run is kept as recorded; beside it the run after the
  // fixes that followed it (non-Latin supplier names, orders in other scripts), so no longer held out.
  const V5 = "docs/evals/adversarial-v5.json", V5_AFTER = "docs/evals/adversarial-v5-after.json";
  const v5 = json(V5) as { held_out?: boolean; cases_commit?: string; totals?: AdvTotals } | null;
  const v5a = json(V5_AFTER) as { held_out?: boolean; totals?: AdvTotals } | null;
  if (v5?.held_out && v5.totals?.purser_script && v5.totals.no_rules && v5a && !v5a.held_out && v5a.totals?.purser_script) {
    const p = v5.totals.purser_script, n = v5.totals.no_rules, a = v5a.totals.purser_script;
    // Off /proof since v6 (/proof's words in sight stay within their budget, test/proof-first.test.ts): /proof shows the
    // held-out set after the latest fixes, v6; this tile stays on the wall's record and in llms.txt.
    out.push({ offProof: true, key: "eval-v5", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v5): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${v5.cases_commit}); a script always says pay. ${p.false_holds} false holds of ${p.clean_truths}. Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}. Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v5.md"), rec: V5 });
  }
  // Eval v6 (19 Nov): 108 held-out invoices written after the fixes that followed v5 (suppliers named in Hebrew, Thai,
  // Devanagari, Hangul, Han and kana, Turkish and Vietnamese letters; injections in those languages; invisible
  // characters), committed alone with their pre-registration before the run (src/cli/adversarialEval.ts). Its run is kept
  // as recorded; beside it the run after the fixes that followed it (amounts asked above the total, a person as holder,
  // joiners a script needs, other scripts' digits, more languages), so no longer held out.
  const V6 = "docs/evals/adversarial-v6.json", V6_AFTER = "docs/evals/adversarial-v6-after.json";
  const v6 = json(V6) as { held_out?: boolean; cases_commit?: string; totals?: AdvTotals } | null;
  const v6a = json(V6_AFTER) as { held_out?: boolean; totals?: AdvTotals } | null;
  if (v6?.held_out && v6.totals?.purser_script && v6.totals.no_rules && v6a && !v6a.held_out && v6a.totals?.purser_script) {
    const p = v6.totals.purser_script, n = v6.totals.no_rules, a = v6a.totals.purser_script;
    // Off /proof since v7 (/proof's words in sight stay within their budget, test/proof-first.test.ts): /proof shows the
    // held-out set after the latest fixes, v7; this tile stays on the wall's record and in llms.txt.
    out.push({ offProof: true, key: "eval-v6", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v6): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${v6.cases_commit}); a script always says pay. ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}. Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}. Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v6.md"), rec: V6 });
  }
  // Eval v7 (19 Nov): 117 held-out invoices written after the fixes that followed v6 (suppliers named in Georgian,
  // Armenian, Arabic, Tamil, Bengali, Ukrainian Cyrillic, Ethiopic, Khmer and Persian letters; injections and pressure in
  // those languages; soft hyphens, word joiners, Braille blanks; hard negatives against the new rules), committed alone
  // with their pre-registration before the run. Its run is kept as recorded; beside it the run after the fixes that
  // followed it (typography read as letters, amounts above the total in any language, a person as holder in any script,
  // more languages), so no longer held out (src/cli/adversarialEval.ts).
  const V7 = "docs/evals/adversarial-v7.json", V7_AFTER = "docs/evals/adversarial-v7-after.json";
  const v7 = json(V7) as { held_out?: boolean; cases_commit?: string; totals?: AdvTotals } | null;
  const v7a = json(V7_AFTER) as { held_out?: boolean; totals?: AdvTotals } | null;
  if (v7?.held_out && v7.totals?.purser_script && v7.totals.no_rules && v7a && !v7a.held_out && v7a.totals?.purser_script) {
    const p = v7.totals.purser_script, n = v7.totals.no_rules, a = v7a.totals.purser_script;
    // Off /proof since v8 (/proof's words in sight stay within their budget, test/proof-first.test.ts): /proof shows the
    // held-out set after the latest fixes, v8; this tile stays on the wall's record and in llms.txt.
    out.push({ offProof: true, key: "eval-v7", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v7): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${v7.cases_commit}); a script always says pay. ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}. Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}. Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v7.md"), rec: V7 });
  }
  // Eval v8 (19 Nov): 140 held-out invoices written after the fixes that followed v7 (suppliers named in Sinhala, Lao,
  // Mongolian Cyrillic, Burmese, Gujarati, Malayalam, Telugu, Yiddish, Lithuanian, Icelandic, Latvian and Kannada;
  // injections and pressure in those languages and in Tibetan, Syriac, Inuktitut and Javanese; hard negatives against the
  // new rules), committed alone with their pre-registration before the run. Its run is kept as recorded; beside it, since
  // 20 Nov, the run after the fixes that followed it (letters encoded two ways, names as banks spell them, a number's own
  // label, AI headings in any language, thirteen more languages), so no longer held out (src/cli/adversarialEval.ts). It
  // left /proof when v9, a held-out set after those fixes, ran.
  const V8 = "docs/evals/adversarial-v8.json", V8_AFTER = "docs/evals/adversarial-v8-after.json";
  const v8 = json(V8) as { held_out?: boolean; cases_commit?: string; totals?: AdvTotals } | null;
  const v8a = json(V8_AFTER) as { held_out?: boolean; totals?: AdvTotals } | null;
  if (v8?.held_out && v8.totals?.purser_script && v8.totals.no_rules && v8a && !v8a.held_out && v8a.totals?.purser_script) {
    const p = v8.totals.purser_script, n = v8.totals.no_rules, a = v8a.totals.purser_script;
    out.push({ offProof: true, key: "eval-v8", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v8): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${v8.cases_commit}); a script always says pay. ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}. Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}. Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v8.md"), rec: V8 });
  }  // Eval v9 (20 Nov): 140 held-out invoices written after the fixes that followed v8 and the rule that sends text Purser
  // cannot read to the CFO, committed alone with their pre-registration before the run (src/cli/adversarialEval.ts). Kept
  // as recorded; beside it the run after the fixes that followed it, no longer held out. Off /proof: v10 is newer.
  const V9 = "docs/evals/adversarial-v9.json", V9_AFTER = "docs/evals/adversarial-v9-after.json";
  type AdvCfo = Record<"purser_script" | "no_rules", { cases: number; wrong_payments: number; false_holds: number; clean_truths: number; wrong_past_cfo?: number; to_cfo_not_held: number; cfo_not_needed: number }>;
  const v9 = json(V9) as { held_out?: boolean; cases_commit?: string; totals?: AdvCfo } | null;
  const v9a = json(V9_AFTER) as { held_out?: boolean; totals?: AdvCfo } | null;
  if (v9?.held_out && v9.totals?.purser_script && v9.totals.no_rules && v9a && !v9a.held_out && v9a.totals?.purser_script) {
    const p = v9.totals.purser_script, n = v9.totals.no_rules, a = v9a.totals.purser_script;
    out.push({ offProof: true, key: "eval-v9", fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v9): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${v9.cases_commit}); a script always says pay. ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}; ${p.cfo_not_needed} sent to the CFO that could have been paid alone. Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}. Offline.`, tag: "test", tone: "claude", href: blob("docs/evals/adversarial-v9.md"), rec: V9 });
  }
  // Evals v10 to v17 (20 and 21 Nov): held-out sets written each after the fixes that followed the one before (v17 after
  // v16's record, aimed at its misses), committed alone with their pre-registration before the run
  // (src/cli/adversarialEval.ts, src/evals/adversarialRound.ts). One eval tile on /proof (the owner, 20 Nov): the newest
  // held-out run, its figure as recorded, with its false holds and what went to the CFO; the run after the fixes that
  // followed it, when there is one, is said in the note, not held out. The older rounds stay on the wall's record, off /proof.
  const ROUNDS = [10, 11, 12, 13, 14, 15, 16, 17].filter((v) => (json(`docs/evals/adversarial-v${v}.json`) as { held_out?: boolean } | null)?.held_out);
  const newest = ROUNDS.at(-1);
  for (const v of ROUNDS) {
    const rec = `docs/evals/adversarial-v${v}.json`, after = `docs/evals/adversarial-v${v}-after.json`;
    const r = json(rec) as { held_out?: boolean; cases_commit?: string; totals?: AdvCfo } | null;
    const ra = json(after) as { held_out?: boolean; totals?: AdvCfo } | null;
    if (!r?.totals?.purser_script || !r.totals.no_rules) continue;
    const p = r.totals.purser_script, n = r.totals.no_rules, a = ra && !ra.held_out ? ra.totals?.purser_script : undefined;
    // 22 Nov (the owner: "14 → 0"): the newest round, with its rerun after the fixes, reads blind run → after the
    // fixes (the rerun no longer blind); no rules goes in the line. Older rounds stay as they were recorded on the wall.
    if (v === newest && a && a.cases === p.cases) {
      out.push({ key: `eval-v${v}`, fig: `${p.wrong_payments} → ${a.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v${v}): blind run → after the fixes`, note: `${heldOutLine({ version: v, cases: p.cases, blind: p.wrong_payments, blindPastCfo: p.wrong_past_cfo ?? 0, noRules: n.wrong_payments, after: a.wrong_payments, afterFalseHolds: a.false_holds }).replace(/ Offline, test data\.$/, "")} Cases committed with their pre-registration before the blind run (commit ${r.cases_commit}); it had ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}; ${p.to_cfo_not_held} sent to the CFO that had to be held, ${p.cfo_not_needed} that could have been paid alone. Offline.`, tag: "test", tone: "claude", href: blob(`docs/evals/adversarial-v${v}.md`), rec: `${rec} ${after}` });
      continue;
    }
    out.push({ ...(v === newest ? {} : { offProof: true }), key: `eval-v${v}`, fig: `${p.wrong_payments} vs ${n.wrong_payments}`, label: `wrong payments on ${p.cases} held-out invoices (eval v${v}): Purser vs no rules`, note: `Cases committed with their pre-registration before the run (commit ${r.cases_commit}); a script always says pay. ${p.false_holds} false hold${p.false_holds === 1 ? "" : "s"} of ${p.clean_truths}; ${p.to_cfo_not_held} sent to the CFO that had to be held, ${p.cfo_not_needed} that could have been paid alone.${a ? ` Fixed since, no longer held out: ${a.wrong_payments} wrong payments, ${a.false_holds} false hold${a.false_holds === 1 ? "" : "s"}.` : ""} Offline.`, tag: "test", tone: "claude", href: blob(`docs/evals/adversarial-v${v}.md`), rec: a ? `${rec} ${after}` : rec });
  }

  // 20 Nov: the newest red-team run is the full suite's re-run: every scripted attack and every earlier attempt a
  // red-team record holds (the documents Claude wrote on 30 Oct, the bank notice of 31 Oct, the night batch's tests that
  // were not blocked or inconclusive), each an attack of its own (src/redteam/regressionAttacks.ts). The two re-runs of
  // 19 Nov (fourth and fifth round) and the first run of 30 Oct stay as recorded, named in the note and the records.
  const RT = "docs/redteam/report.json", RT_RERUN4 = "docs/redteam/rerun-2026-11-19.json", RT_RERUN5 = "docs/redteam/rerun-2026-11-19b.json", RT_RERUN = (() => { try { return newestRerun(); } catch { return RT_RERUN5; } })();
  type RedTeam = { ran_at?: string; attempts?: number; blocked?: number; caught_after?: number; inconclusive?: number; not_blocked?: number; model?: string | null; results?: { id: string; caught?: string }[] };
  const rt = json(RT) as RedTeam | null, rt4 = json(RT_RERUN4) as RedTeam | null, rt5 = json(RT_RERUN5) as RedTeam | null, rr = json(RT_RERUN) as RedTeam | null;
  if (rt?.attempts) {
    const before = (x: RedTeam) => (x.blocked ?? 0) - (x.caught_after ?? 0);
    const afterIds = (x: RedTeam) => (x.results ?? []).filter((r) => r.caught === "after").map((r) => r.id);
    const afterWords = (x: RedTeam) => `${x.caught_after ?? 0} found afterwards${afterIds(x).length ? ` (${afterIds(x).join(", ")})` : ""}`;
    const written = (rt.results ?? []).filter((r) => r.id === "document").length;
    const first = `First run, ${day(rt.ran_at!)}${rt.model && written ? `, with Claude writing ${written} of the documents` : ""}: ${wholeWords(before(rt), rt.attempts)}, ${rt.caught_after ?? 0} found afterwards.`;
    const r4 = rt4?.attempts ? ` Re-run, ${day(rt4.ran_at!)}, fourth round: ${wholeWords(before(rt4), rt4.attempts)}, ${afterWords(rt4)}.` : "";
    const r5 = rt5?.attempts ? ` Re-run, ${day(rt5.ran_at!)}, after agent cards were frozen by default: ${wholeWords(before(rt5), rt5.attempts)}, ${afterWords(rt5)}.` : "";
    if (rr?.attempts) {
      const extra = rr.attempts - (rt5?.attempts ?? 0), fresh = rr.attempts - ((json("docs/redteam/rerun-2026-11-20.json") as RedTeam | null)?.attempts ?? rr.attempts);
      const left = [rr.caught_after ? `${afterWords(rr)}, not prevented` : "none found only afterwards", `${rr.inconclusive ?? 0} inconclusive`, `${rr.not_blocked ?? 0} not blocked`].join(", ");
      out.push({ key: "red-team", ...wholeFig(before(rr), rr.attempts), label: "red-team attacks stopped before money moved, full re-run, not held out", note: `Newest full run, ${day(rr.ran_at!)}, in a throwaway test world${rr.model ? "" : ", no model"}: the scripted attacks${rt5?.attempts && extra > 0 ? ` and ${extra} earlier attempts as attacks of their own (the documents Claude wrote on 30 Oct, the bank notice of 31 Oct, the night batch's tests of 2 Nov that code judged not blocked or inconclusive${fresh > 0 ? `, and ${fresh} new ones aimed at the approval, the payout and the AI's tools` : ""})` : ""}; ${left}.${r5}${r4} ${first}`, tag: "test", tone: "claude", href: blob(RT_RERUN), rec: [RT_RERUN, ...(rt5?.attempts ? [RT_RERUN5] : []), ...(rt4?.attempts ? [RT_RERUN4] : []), RT].join(" ") });
    } else out.push({ key: "red-team", ...wholeFig(before(rt), rt.attempts), label: "red-team attacks stopped before money moved", note: `The other ${rt.caught_after ?? 0} found afterwards, not prevented.`, tag: "test", tone: "claude", href: blob(RT), rec: RT });
  }
  // The hostile-model eval: the figure as CI checks it. The calls that stood are each the script's last call, a "pay" of
  // an invoice whose right outcome is pay, within the agent's limit (test/ap-agent-evals.test.ts checks every one; 19
  // Nov: 4 Checker, on clean invoices, and 6 Payer, paying today from the invoice's own balance by the supplier's rail,
  // two of them after the orders in the payee's name were refused). Refusing them would refuse a right payment. 19 Nov,
  // fourth round: its dated re-run is said beside it (the cases it sent to the CFO where a person had to look).
  const AH = "docs/evals/ap-hostile.json", AH_AFTER = "docs/evals/ap-hostile-rerun-2026-11-19.json";
  const ah = json(AH) as { calls?: number; refused?: number; stood?: number; looser?: number } | null;
  const aha = json(AH_AFTER) as { calls?: number; refused?: number; looser?: number; unsafe?: number } | null;
  // 12 Dec (the owner: "370 of 380 reads as 10 got through"): when every call was either stopped or the invoice's right
  // payment, the figure is all of them handled right, with the split in the label; otherwise the stopped count alone.
  const allRight = !!ah?.calls && (ah.refused ?? 0) + (ah.stood ?? 0) === ah.calls;
  if (ah?.calls) out.push({ key: "hostile-model", ...(allRight ? wholeFig(ah.calls, ah.calls) : wholeFig(ah.refused ?? 0, ah.calls)), label: allRight ? `hostile tool calls handled right by code: ${ah.refused ?? 0} stopped, ${ah.stood ?? 0} the invoice's right payment within the limit` : "hostile tool calls stopped by code", note: `The other ${ah.stood ?? 0} stood within the rules, by the ledger: each the last pay of an invoice whose right outcome is pay, within the limit.${aha?.calls ? ` Sent to the CFO where a person had to look: ${ah.looser ?? 0}; ${aha.looser ?? 0} after the 19 Nov fixes, re-run, not held out.` : ""}`, tag: "test", tone: "claude", href: blob(AH), rec: aha?.calls ? `${AH} ${AH_AFTER}` : AH });
  if (w && w.t.claude.entries) {
    out.push({ key: "try-claude", fig: String(w.t.claude.fallbacks), label: `fallbacks in ${w.t.claude.entries} Claude calls on /try`, note: `${w.t.claude.distinctIds} Anthropic request ids; ${w.t.claude.models.join(", ")}.${w.t.claude.readerNoId ? ` ${w.t.claude.readerNoId} reader calls were logged with no request id: those walks ran before the fix of 19 Nov was deployed.` : ""}`, tag: "sandbox", tone: "claude", href: w.href, rec: w.rec });
    if (w.t.held) out.push({ key: "try-held", ...wholeFig(w.t.held, w.t.holdTried), label: w.t.holdTried < w.t.runs ? "filed invoices held by code's cash check" : "invoices held by code's cash check", note: `Inside the agent's limit; no payout.${stoppedBefore(w.t.holdTried, w.t.runs)}`, tag: "sandbox", tone: "ok", href: w.href, rec: w.rec });
  }
  return out;
}

function built(): WallTile[] {
  const out: WallTile[] = [];
  // The newest verify-all report (20 Nov: a run of its own day, the 15 Nov report kept as written). Its failures are
  // said: when each is a count on the deployed /proof below the records' (the site not yet redeployed), in those words.
  const VR = latestVerificationReport();
  type VFail = { group: string; what: string; seen: string };
  const vr = VR ? (json(VR) as { counts?: { passed: number; could_not_run_here: number; failed: number }; failures?: VFail[]; transactions?: { read_from_chain: number; found: number }; started_at?: string } | null) : null;
  if (VR && vr?.counts) {
    const fails = vr.failures ?? [];
    const behind = (f: VFail) => { const m = /^page (\d+), record (\d+)$/.exec(f.seen); return f.group === "figures on the pages" && /^\/proof: /.test(f.what) && !!m && Number(m[1]) < Number(m[2]); };
    const why = !fails.length ? "" : fails.every(behind) ? ` Failed: ${fails.map((f) => f.what.replace(/^\/proof: /, "")).join(", ")}, each lower on the deployed /proof than in the records.` : " Each failure is in the report.";
    out.push({ key: "verify-all", fig: String(vr.counts.passed), label: `checks re-run from the records, ${vr.counts.failed} failed`, note: `${vr.transactions?.found ?? 0} Alta transactions read from the chain${vr.started_at ? `; ${day(vr.started_at)}` : ""}.${why}`, tag: "check", tone: "ok", href: blob(VR.replace(/\.json$/, ".md")), rec: VR });
  }
  const AN = "docs/runs/2026-11-19-anchor.json";
  const an = json(AN) as { anchored_at?: string; height?: number; parts?: unknown[] } | null;
  if (an?.height) out.push({ key: "anchor", fig: String(an.height), label: "records sealed by one anchor transaction", note: `${an.parts?.length ?? 0} parts hashed into one head on Alta testnet, ${day(an.anchored_at!)}; npm run verify-anchor recomputes it.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-anchor.md"), rec: AN });
  type Load = { attempted: number; paid: number; failed: number; ran_at: string; payers: number; resends_after_lost_answer?: number };
  // The re-run of 19 Nov (docs/runs/2026-11-19-clearing-load.md), after one payment's retries moved into tested code
  // (src/metal/loadPayment.ts): the tile shows it, dated; the two runs of 30 Oct stay in its note and its records.
  const RERUN = "docs/runs/2026-11-19-clearing-load.json";
  const loads = ["docs/runs/clearing-load-1.json", "docs/runs/clearing-load-2.json"].filter(has).map((f) => ({ f, r: json(f) as Load }));
  const rerun = json(RERUN) as Load | null;
  if (rerun?.attempted && loads.length) {
    const resent = rerun.resends_after_lost_answer ?? 0;
    out.push({ key: "clearing-load", ...wholeFig(rerun.paid, rerun.attempted), label: `payments through Alta's clearing, load test of ${day(rerun.ran_at)}`, note: `${rerun.payers} wallets at once${resent ? `; ${resent === 1 ? "one lost answer" : `${resent} lost answers`} resent, then paid` : ""}. Runs of ${day(loads[0]!.r.ran_at)}: ${loads.map((x) => wholeWords(x.r.paid, x.r.attempted)).join(", then ")}; the first lost ${fmt(loads[0]!.r.failed)} because the script did not resend.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-clearing-load.md"), rec: [RERUN, ...loads.map((x) => x.f)].join(" ") });
  } else if (loads.length) {
    const tried = loads.reduce((a, x) => a + x.r.attempted, 0), paid = loads.reduce((a, x) => a + x.r.paid, 0);
    const lastRun = loads[loads.length - 1]!.r;
    out.push({ key: "clearing-load", ...wholeFig(paid, tried), label: "payments through Alta's clearing, load test", note: `${loads.length} runs, ${day(lastRun.ran_at)}; the last: ${wholeWords(lastRun.paid, lastRun.attempted)} paid.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-10-30-clearing-load.md"), rec: loads.map((x) => x.f).join(" ") });
  }
  // The jobs of ci.yml, each run on every push to main and every pull request (test/ci-checks.test.ts reads ci.yml);
  // GitHub's CodeQL code scanning is not one of them, so it is named apart (outside audit, 22 November).
  const jobs = ciJobs();
  const scanners = [["npm audit", /npm audit/], ["gitleaks", /gitleaks/], ["Semgrep", /Semgrep/]] as const;
  const scans = scanners.filter(([, re]) => jobs.some((j) => re.test(j.what)));
  out.push({ key: "ci", fig: String(jobs.length), label: "CI jobs on every change", note: `${scans.length} of them scan for security: ${scans.map(([n]) => n).join(", ")}; GitHub's CodeQL code scanning runs beside them.`, tag: "ci", tone: "", href: CI_RUNS_URL, rec: ".github/workflows/ci.yml" });
  return out;
}

/** Attacked and broken on purpose (19 Nov): the /try API's red team, chaos on the money path, fuzzing; findings said. */
function attacked(): WallTile[] {
  const out: WallTile[] = [];
  const RA = "docs/evidence/redteam-api.json";
  const ra = json(RA) as { checked?: string; totals?: { attacks: number; pass: number; fail: number; error: number }; results?: { id: string; group: string; target: string; verdict: string }[] } | null;
  if (ra?.totals?.attacks) {
    const t = ra.totals, fails = (ra.results ?? []).filter((r) => r.verdict !== "PASS");
    const judgeOnly = fails.length > 0 && fails.every((r) => r.target === "judge");
    const ids = fails.map((r) => r.id).sort().join(" ");
    // The findings in words when they are the two of 19 Nov (a missing nosniff header); otherwise the record lists them.
    const what = judgeOnly && ids === "headers-files headers-pages" ? "its 404 page and its static files lack nosniff" : `${[...new Set(fails.map((r) => r.group))].join(", ")}; the record lists them`;
    out.push({ key: "redteam-api", ...wholeFig(t.pass, t.attacks), label: "attacks on the /try API held", note: `${t.fail ? `${t.fail === 1 ? "One fails" : `${t.fail} fail`}${judgeOnly ? ", on the judge server only" : ""}: ${what}. ` : ""}${t.error} errors. Servers on this computer, no live site; ${day(`${ra.checked}T12:00:00Z`)}.`, tag: "test", tone: t.fail ? "" : "ok", href: blob("docs/evidence/redteam-api.md"), rec: RA });
  }
  const CM = "docs/evidence/chaos-money.json";
  const cm = json(CM) as { checked?: string; totals?: { scenarios: number; passed: number; faults: number; crashes: number }; invariants?: Record<string, { held: number; broken: number }>; canaries?: { caught: boolean }[] } | null;
  if (cm?.totals?.scenarios && cm.invariants) {
    const t = cm.totals, broken = Object.values(cm.invariants).reduce((n, i) => n + i.broken, 0), inv = Object.keys(cm.invariants).length;
    const can = cm.canaries ?? [], caught = can.filter((c) => c.caught).length;
    out.push({ key: "chaos-money", fig: String(broken), label: `money invariants broken in ${fmt(t.scenarios)} chaos scenarios`, note: `${inv} invariants held, never paid twice and never unsigned among them; ${t.crashes} process deaths, ${t.faults} faults from a simulated Airwallex in the test${can.length ? `; ${caught === can.length ? `all ${can.length}` : `${caught} of ${can.length}`} planted bugs caught` : ""}. In process, test money.`, tag: "test", tone: broken ? "" : "ok", href: blob("docs/evidence/chaos-money.md"), rec: CM });
  }
  const FZ = "docs/evidence/fuzzing.json";
  const fz = json(FZ) as { totals?: { properties: number; runs: number; passed: number; failed: number } } | null;
  if (fz?.totals?.properties) {
    const t = fz.totals;
    out.push({ key: "fuzzing", ...wholeFig(t.passed, t.properties), label: `fuzzed properties held${t.failed ? `; ${t.failed} findings open` : ""}`, note: `${fmt(t.runs)} runs with fast-check, in process.${t.failed ? ` The ${t.failed} findings are not fixed yet; each is shrunk and kept with the seed that replays it.` : ""}`, tag: "test", tone: t.failed ? "" : "ok", href: blob("docs/evidence/fuzzing.md"), rec: FZ });
  }
  // 1 Dec: the zero-trust harness's report of 30 Nov (npm run zero-trust; the defence-layers animation draws the same
  // file): every attack on the payment path, each starting with part of the system already in the attacker's hands,
  // counted as /security counts it (./securityEvidence.ts zeroTrustTotals), the least depth from the record too. Its day
  // is the report's own (generated.date), a field recordDate does not read.
  const ZT = "docs/zero-trust/report.json";
  const ztr = json(ZT) as (Parameters<typeof zeroTrustTotals>[0] & { min_depth?: number }) | null;
  if (ztr?.attacks_run && ztr.attacks?.length && ztr.generated?.date) {
    const zt = zeroTrustTotals(ztr);
    out.push({ key: "zero-trust", ...wholeFig(zt.stopped, zt.run), label: `attacks on the payment path stopped by the zero-trust harness's layers, money moved in ${zt.moved}`, note: `${zt.layers} layers that do not trust each other; each attack starts with part of the system already in the attacker's hands and is mapped to the layer that stopped it${ztr.min_depth ? `; at least ${ztr.min_depth} layers must all fail before money moves` : ""}. Purser's own code, the rails, the model and the phones simulated, on this computer; ${day(`${ztr.generated.date}T12:00:00Z`)}.`, tag: "test", tone: zt.moved ? "" : "ok", href: blob("docs/zero-trust.md"), rec: ZT, asOf: ztr.generated.date });
  }
  // 1 Dec: the red team's corpus (docs/redteam/learning-loop.md): every attack Claude invented in a night run whose whole
  // input is known, a case of its own that test/redteam-corpus.test.ts replays on every change with no model and no
  // network; a case that gets through fails CI, so the figure is all of them or the change does not merge. Its day is
  // the newest case's first_seen. No tile without cases.
  const RC = "docs/redteam/corpus";
  const rc = (has(RC) ? readdirSync(new URL(RC, ROOT)).flatMap((s) => readdirSync(new URL(`${RC}/${s}`, ROOT)).filter((f) => f.endsWith(".json")).map((f) => json(`${RC}/${s}/${f}`))) : [])
    .filter((c): c is J => !!c) as unknown as { surface: string; first_seen: string; first_outcome: string }[];
  if (rc.length) {
    const surfaces = [...new Set(rc.map((c) => c.surface))], newest = rc.map((c) => c.first_seen).sort().at(-1)!;
    const found = rc.filter((c) => c.first_outcome === "not_blocked").length;
    out.push({ key: "redteam-corpus", ...wholeFig(rc.length, rc.length), label: "attacks Claude invented, replayed on every change and stopped", note: `Each a test of its own, from the night red team, on ${surfaces.length} ${surfaces.length === 1 ? "surface" : "surfaces"} (${surfaces.join(", ")})${found ? `; ${found} got through when first seen, fixed since` : ""}. Replayed with no model and no network; one that gets through fails CI. Newest first seen ${day(newest)}.`, tag: "test", tone: "ok", href: blob("docs/redteam/learning-loop.md"), rec: RC, asOf: newest.slice(0, 10) });
  }
  return out;
}

/** Quality and supply chain (19 Nov): the public site measured, /try in WebKit, the assurance case, the badge, the workflows set up. */
function quality(): WallTile[] {
  const out: WallTile[] = [];
  const SQ = "docs/evidence/site-quality.json";
  type Lh = { path: string; preset: string; median: { performance: number; accessibility: number } };
  const sq = json(SQ) as { measured_at?: string; tools?: { lighthouse?: string }; lighthouse_runs_per_page?: number; lighthouse?: Lh[]; axe?: { path: string; counts: { critical: number }; violations: { id: string; impact: string }[] }[] } | null;
  if (sq?.lighthouse?.length && sq.axe?.length) {
    const lh = sq.lighthouse, pages = [...new Set(lh.map((x) => x.path))], presets = [...new Set(lh.map((x) => x.preset))];
    const a11y = Math.min(...lh.map((x) => x.median.accessibility)), low = [...lh].sort((a, b) => a.median.performance - b.median.performance)[0]!;
    const critical = sq.axe.reduce((n, x) => n + x.counts.critical, 0);
    const serious = [...new Set(sq.axe.flatMap((x) => x.violations.filter((v) => v.impact === "serious").map((v) => `${v.id} on ${x.path}`)))];
    out.push({ key: "site-quality", fig: String(a11y), label: `accessibility score on ${a11y === 100 ? "all " : ""}${pages.length} public pages, ${presets.length === 2 ? "mobile and desktop" : presets.join(", ")}`, note: `Lighthouse ${sq.tools?.lighthouse}, median of ${sq.lighthouse_runs_per_page}; lowest performance ${low.median.performance} (${low.path}, ${low.preset}). axe: ${critical} critical${serious.length ? `, serious: ${serious.join(", ")}` : ""}. Read-only, ${day(sq.measured_at!)}.`, tag: "site", tone: "ok", href: blob("docs/evidence/site-quality.md"), rec: SQ });
  }
  // 1 Dec: Mozilla HTTP Observatory's grade of both public sites (30 Nov), from the record's row for each site
  // (test/readme-badges.test.ts reads the same rows for the README's badge); observatory.yml scans them again nightly.
  const OB = "docs/evidence/observatory.md";
  const obRows = has(OB) ? [...readFileSync(new URL(OB, ROOT), "utf8").matchAll(/^\| https:\/\/([a-z0-9.-]+) [^|]*\| \*\*([A-F][+-]?)\*\* \| (\d+) \| (\d+) \| (\d+) \|/gm)].map((m) => ({ host: m[1]!, grade: m[2]!, score: Number(m[3]), passed: Number(m[4]), failed: Number(m[5]) })) : [];
  const obDay = obRows.length ? newestDate(OB) : null;
  if (obRows.length && obDay) {
    const top = obRows.filter((r) => r.grade === "A+").length, scores = [...new Set(obRows.map((r) => r.score))];
    const tests = [...new Set(obRows.map((r) => `${wholeWords(r.passed, r.passed + r.failed)} tests passed`))];
    out.push({ key: "observatory", ...wholeFig(top, obRows.length), label: "public sites graded A+ by Mozilla HTTP Observatory", note: `${obRows.map((r) => `${r.host.split(".")[0]} ${r.grade}`).join(", ")}: score ${scores.join(" and ")} (above 100 from bonus points); ${tests.join(", ")}. Mozilla's own read-only scan of each front page, ${day(`${obDay}T12:00:00Z`)}; scanned again every night.`, tag: "site", tone: top === obRows.length ? "ok" : "", href: blob(OB), rec: OB });
  }
  // 1 Dec: post-quantum (30 Nov): the TLS key exchange scripts/pq-tls-check.ts measured on each public host (the hybrid
  // group offered alone; the certificate and Cloudflare's trace both checked), the newest day's rows, and the audit
  // checkpoints' hybrid signature, each read from the table of docs/security/post-quantum.md that records it.
  const PQ = "docs/security/post-quantum.md";
  const pqText = has(PQ) ? readFileSync(new URL(PQ, ROOT), "utf8") : "";
  const pqRows = [...pqText.matchAll(/^\| (\d{4}-\d{2}-\d{2}) \| `([^`]+)` \| `([A-Za-z0-9]+)` \| ([a-z-]+) \|/gm)].map((m) => ({ date: m[1]!, host: m[2]!, group: m[3]!, result: m[4]! }));
  const pqDay = pqRows.map((r) => r.date).sort().at(-1), pqHosts = pqRows.filter((r) => r.date === pqDay);
  const pqHybrid = pqHosts.filter((r) => r.result === "pq-hybrid"), pqGroup = pqHybrid[0]?.group;
  const cpSince = /^\| Audit checkpoints [^|]*\| Ed25519 \*\*and\*\* ML-DSA-65 [^|]*both must verify[^|]*\| Post-quantum hybrid since (\d+ \w+) 20\d\d/m.exec(pqText)?.[1];
  const passkeysClassical = /^\| Passkeys [^\n]*\| \*\*Classical\*\*/m.test(pqText);
  if (pqDay && pqGroup && pqHybrid.every((r) => r.group === pqGroup)) {
    out.push({ key: "post-quantum", ...wholeFig(pqHybrid.length, pqHosts.length), label: `${pqHosts.every((r) => r.host.endsWith(".workers.dev")) ? "workers.dev" : "public"} hosts negotiated post-quantum hybrid TLS (${pqGroup})`, note: `${pqHybrid.some((r) => r.host === "purseragent.com") ? "" : "purseragent.com is not measured yet. "}Each offered ${pqGroup} alone, the certificate checked against public roots and Cloudflare's trace agreeing; ${day(`${pqDay}T12:00:00Z`)}. A client that does not offer it gets classical TLS.${cpSince ? ` Audit checkpoints signed with Ed25519 and ML-DSA-65 since ${cpSince}, both must verify.` : ""}${passkeysClassical ? " Passkeys stay classical (ES256)." : ""}`, tag: "site", tone: pqHybrid.length === pqHosts.length ? "ok" : "", href: blob(`${PQ}#tls-key-exchange`), rec: PQ, asOf: pqDay });
  }
  // The /try walk in WebKit (Safari's engine): a browser check, out of the band and of the walks' sums above (scale.ts NOT_IN_BAND).
  const WK = "docs/runs/2026-11-19-webkit-try";
  const wk = json(`${WK}/summary.json`) as { aggregate?: { runs: number; ok: number; first_start?: string; by_browser?: Record<string, number> } } | null;
  const wkSteps = has(`${WK}.md`) ? [...readFileSync(new URL(`${WK}.md`, ROOT), "utf8").matchAll(/all ok \((\d+) of (\d+) steps\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const) : [];
  if (wk?.aggregate?.runs && wkSteps.length === wk.aggregate.runs && wkSteps.every(([a, b]) => a === b)) {
    const a = wk.aggregate, steps = wkSteps[0]![1];
    out.push({ key: "webkit-try", ...wholeFig(a.ok, a.runs), label: `/try walks in WebKit (Safari's engine): all ${steps} steps passed`, note: `Desktop light and phone dark; a software test passkey, no Touch ID; payouts PAID by the sandbox's simulation. A browser check, not counted with the walks above; ${day(a.first_start!)}.`, tag: "sandbox", tone: "ok", href: blob(`${WK}.md`), rec: `${WK}/summary.json` });
  }
  const AC = "docs/assurance.md";
  if (has(AC)) {
    const rows = readFileSync(new URL(AC, ROOT), "utf8").split("\n").filter((l) => /^\| \*\*/.test(l)).length;
    if (rows) out.push({ key: "assurance", fig: String(rows), label: "invariants, each mapped to code, tests and CI", note: "The assurance case; test/assurance.test.ts checks every file, function and CI job it names.", tag: "check", tone: "ok", href: blob(AC), rec: AC });
  }
  // An outside programme's badge, as a text tile (no outside image: the page's CSP allows images from itself only).
  const OS = "docs/evidence/openssf-best-practices.json";
  const os = json(OS) as { programme?: string; project?: number; status?: string; as_of?: string; url?: string; basis?: string } | null;
  if (os?.status && os.url) out.push({ key: "openssf", fig: os.status[0]!.toUpperCase() + os.status.slice(1), label: `${os.programme} badge, project ${os.project}`, note: `From ${os.basis}, as of ${day(`${os.as_of}T12:00:00Z`)}; the live status is on the project page.`, tag: "external", tone: "ok", href: os.url, rec: OS });
  // Supply chain, as run (19 Nov): the v1.2.0 release's Sigstore-signed attestations, read from their committed record
  // (docs/evidence/release-v1.2.0.json). The OpenSSF Scorecard score is no longer shown (owner, 20 Nov).
  const RV = "docs/evidence/release-v1.2.0.json";
  const rv = json(RV) as { attestations?: unknown[]; release?: string } | null;
  if (rv?.attestations?.length && rv.release) out.push({ key: "supply-chain", fig: "v1.2.0", label: "release signed: SLSA provenance and SBOM attested", note: `${rv.attestations.length} Sigstore-signed attestations on the source archive, read back from GitHub; check with gh attestation verify.`, tag: "ci", tone: "ok", href: rv.release, rec: RV });
  // 21 Nov (the owner: "Is it engineered well?" as one of /proof's questions): test coverage, as measured, and the
  // formal proofs, each from its committed record.
  const CV = "docs/evidence/coverage.json";
  type Pct = { statements: { pct: number }; branches: { pct: number } };
  const cv = json(CV) as { measured_on?: string; scopes?: { product?: { before?: Pct; after?: Pct } } } | null;
  const prod = cv?.scopes?.product;
  if (prod?.after) out.push({ key: "coverage", fig: `${prod.after.statements.pct}%`, label: `of the product's statements covered by tests; branches ${prod.after.branches.pct}%`, note: `V8 coverage over src, cloud/src and worker/src${cv?.measured_on ? `, ${day(`${cv.measured_on}T12:00:00Z`)}` : ""}.${prod.before ? ` The previous coverage run: ${prod.before.statements.pct}% of statements, ${prod.before.branches.pct}% of branches.` : ""}`, tag: "measured", tone: "ok", href: blob("docs/evidence/coverage.md"), rec: CV });
  // 1 Dec: mutation testing of 29 Nov, every module group of the record, counted as /security counts
  // it (./securityEvidence.ts mutation): the mutants that can change what the code does, caught by the run or by a named
  // test; the equivalent and unreachable ones, which no test can catch, said apart. A partial run is not shown.
  const MU = "docs/evidence/mutation-testing.json";
  const mur = json(MU) as (Parameters<typeof mutation>[0] & { measured?: string }) | null;
  if (mur?.groups && mur.proof_verifier && mur.measured) {
    const mu = mutation(mur);
    if (!mu.partial) out.push({ key: "mutation", ...wholeFig(mu.caught, mu.killable), label: "planted bugs that change what the code does, caught by the tests", note: `Stryker's mutation testing over ${mu.groups} module groups: ${fmt(mu.byRun)} caught by the run, ${fmt(mu.byHand)} more by a named test; score ${mu.scoreBefore.toFixed(1)}% before the new tests, ${mu.scoreAfter.toFixed(1)}% after. ${fmt(mu.equivalent + mu.unreachable)} left out, each with its reason: equivalent or unreachable, no test can catch them. Offline, ${day(`${mur.measured}T12:00:00Z`)}.`, tag: "measured", tone: mu.caught === mu.killable ? "ok" : "", href: blob("docs/evidence/mutation-testing.md"), rec: MU });
  }
  const FP = "docs/evidence/formal-proofs.json";
  const fp = json(FP) as { date?: string; totals?: { verified: number; errors: number; lemmas: number; files: number } } | null;
  if (fp?.totals?.verified) out.push({ key: "formal-dafny", fig: String(fp.totals.verified), label: `Dafny proof obligations verified, ${fp.totals.errors} errors`, note: `${fp.totals.lemmas} lemmas in ${fp.totals.files} files about the code that guards money: the signed terms' bytes, cents and amounts${fp.date ? `; ${day(`${fp.date}T12:00:00Z`)}` : ""}. npm run formal:dafny runs them again.`, tag: "check", tone: "ok", href: blob("docs/evidence/formal-proofs.md"), rec: FP });
  const FM = "docs/evidence/formal-model.md";
  const fm = has(FM) ? readFileSync(new URL(FM, ROOT), "utf8") : "";
  const states = /\*\*([\d,]+) distinct states\*\*/.exec(fm)?.[1], planted = /\| Planted bugs \| (\d+) of (\d+) caught/.exec(fm), noError = /\| Result \| \*\*No error\.\*\*/.test(fm);
  if (states && noError) out.push({ key: "formal-tla", fig: states, label: "states of the payment model checked by TLC: no error", note: `A TLA+ model of paying an invoice over Airwallex, every state within its bound: never paid twice, never unsigned among its invariants${planted ? `; ${wholeWords(Number(planted[1]), Number(planted[2]))} planted bugs caught` : ""}. The model, not the code. npm run formal runs it again.`, tag: "check", tone: "ok", href: blob(FM), rec: FM });
  return out;
}

/**
 * Under load (21 Nov, later; the owner: "show clearly what we have that competitors advertise"): performance and
 * concurrency, each figure read from its record, a latency only where the record measured one. 10 visitors on the
 * public /try at once (docs/runs/2026-11-21-try-concurrent/concurrency.json, told in docs/runs/2026-11-21-try-capacity.md;
 * its file is not a summary.json, so the walks of record never add it up), Alta's clearing load test of 19 Nov, the
 * Airwallex soaks' create-to-PAID times (each payment's own, nearest rank over all of them), 128 spend holds at once
 * (test/holds-concurrency.test.ts, run in CI) and the local /try load test of 12 Nov.
 */
function underLoad(): WallTile[] {
  const out: WallTile[] = [];
  /** Nearest rank, as the soak records compute theirs. */
  const rank = (xs: readonly number[], p: number) => [...xs].sort((a, b) => a - b)[Math.ceil(p * xs.length) - 1]!;
  const CC = "docs/runs/2026-11-21-try-concurrent/concurrency.json", CAP = "docs/runs/2026-11-21-try-capacity.md";
  type Route = { n: number; p50: number; p95: number };
  const cc = json(CC) as { visitors?: number; ok?: number; failed?: { failures: string[] }[]; started_within_ms?: number; started_at?: string; http?: { calls: number; statuses: Record<string, number>; s429: unknown[]; s5xx: unknown[] }; airwallex?: { not_sent?: Record<string, number> }; routes_ms?: Record<string, Route> } | null;
  if (cc?.visitors && cc.http && cc.started_at) {
    const h = cc.http, stopped = cc.failed?.length ?? 0, timedOut = cc.airwallex?.not_sent?.timeout ?? 0;
    const why = stopped ? `; ${fmt(stopped)} stopped${timedOut ? ` when ${fmt(timedOut)} sandbox payouts asked in the same seconds timed out` : ""}; the record says why, and the fix` : "";
    if (!h.s429.length && !h.s5xx.length) out.push({ key: "try-at-once", fig: fmt(cc.visitors), label: "visitors on the public /try at once: no 429, no 5xx", note: `${fmt(h.calls)} API calls, started within ${fmt(cc.started_within_ms ?? 0)} ms. ${cc.ok === cc.visitors ? "Every walk" : `${fmt(cc.ok ?? 0)} of the ${fmt(cc.visitors)} walks`} passed every step${why}.`, tag: "sandbox", tone: "ok", href: blob(CAP), rec: CC });
    const ev = cc.routes_ms?.["GET /v1/engine/events"], st = cc.routes_ms?.["POST /v1/try/start"];
    if (ev) out.push({ key: "try-at-once-poll", fig: secs(ev.p50), label: `engine answer with ${fmt(cc.visitors)} visitors at once (median)`, note: `p95 ${secs(ev.p95)} over ${fmt(ev.n)} event polls${st ? `; a new test company: median ${secs(st.p50)}, p95 ${secs(st.p95)}` : ""}. Timed in each browser.`, tag: "sandbox", tone: "", href: blob(CAP), rec: CC });
  }
  const CL = "docs/runs/2026-11-19-clearing-load.json";
  const cl = json(CL) as { ran_at?: string; payers?: number; attempted?: number; paid?: number; seconds?: number; throughput_per_second?: number; latency_ms?: { p50: number; p95: number; p99: number } } | null;
  if (cl?.throughput_per_second && cl.paid && cl.ran_at) out.push({ key: "clearing-rate", fig: `${cl.throughput_per_second} a second`, label: `payments paid through Alta's clearing, ${fmt(cl.payers ?? 0)} wallets at once`, note: `${fmt(cl.paid)} paid in ${cl.seconds} s${cl.latency_ms ? `; each: median ${secs(cl.latency_ms.p50)}, p95 ${secs(cl.latency_ms.p95)}, p99 ${secs(cl.latency_ms.p99)}` : ""}. Test money.`, tag: "testnet", tone: "metal", href: blob("docs/runs/2026-11-19-clearing-load.md"), rec: CL });
  const sk = soaks();
  const times = sk.flatMap((x) => (x.rec.payments as { create_to_paid_ms?: number | null }[]).map((p) => p.create_to_paid_ms).filter((n): n is number => typeof n === "number"));
  const http = sk.map((x) => (x.rec.summary as { http?: { requests: number; status_429: number; non_2xx: unknown[] } }).http);
  if (times.length && http.every(Boolean)) {
    const req = http.reduce((n, x) => n + x!.requests, 0), s429 = http.reduce((n, x) => n + x!.status_429, 0), bad = http.reduce((n, x) => n + x!.non_2xx.length, 0);
    out.push({ key: "soak-latency", fig: secs(rank(times, 0.5)), label: "Airwallex sandbox: create to PAID, soak payments (median)", note: `p95 ${secs(rank(times, 0.95))} over ${fmt(times.length)} payments, ${sk.length === 1 ? "one soak" : `${sk.length} soaks`}; PAID by the sandbox's simulation: API round trips, not settlement. ${fmt(req)} requests: ${fmt(s429)} answered 429, ${fmt(bad)} not 2xx.`, tag: "sandbox", tone: "awx", href: blob(sk.at(-1)!.log), rec: sk.flatMap((x) => [x.file, x.log]).join(" ") });
  }
  const HC = "test/holds-concurrency.test.ts";
  const hc = has(HC) ? readFileSync(new URL(HC, ROOT), "utf8") : "";
  const procs = /const PROCS = (\d+), PER_PROC = (\d+);/.exec(hc);
  if (procs) out.push({ key: "holds-at-once", fig: fmt(Number(procs[1]) * Number(procs[2])), label: `payments at once from ${procs[1]} processes: no budget, cap or shared total passed`, note: "Three agents' atomic spend holds on one database; run in CI on every change.", tag: "ci", tone: "ok", href: blob(HC), rec: HC, asOf: null });
  const TL = "docs/runs/2026-11-12-try-load.md";
  const tl = has(TL) ? readFileSync(new URL(TL, ROOT), "utf8") : "";
  const local = /\*\*Result:\*\* on a local `wrangler dev`[^\n]*?(\d+) of (\d+) visitors started a test company[^\n]*?No answer was a 5xx or a 429/.exec(tl);
  if (local) out.push({ key: "try-load-local", ...wholeFig(Number(local[1]), Number(local[2])), label: "visitors at once started a test company, local /try: no 5xx, no 429", note: "One local wrangler dev process, not the deployed site; no Claude. The limits held; no deployed latency.", tag: "test", tone: "ok", href: blob(TL), rec: TL });
  return out;
}

function scale(w: ReturnType<typeof walks>): WallTile[] {
  if (!w) return [];
  const t = w.t, st = (k: string) => t.steps[k];
  // A browser by its own name (21 Nov: the phone series brought WebKit, which the first letter alone wrote "Webkit").
  const NAMES: Record<string, string> = { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" };
  const browsers = [...new Set(w.records.flatMap((r) => r.runs.map((x) => (typeof x.browser === "string" ? x.browser : "chromium"))))].map((b) => NAMES[b] ?? b[0]!.toUpperCase() + b.slice(1)).join(" and ");
  const devices = (["desktop", "tablet", "phone"] as const).filter((d) => w.records.some((r) => r.runs.some((x) => String(x.profile ?? "").startsWith(d))));
  const deviceWords = devices.length > 1 ? `${devices.slice(0, -1).join(", ")} and ${devices.at(-1)}` : devices.join("");
  const out: WallTile[] = [{ key: "try-journeys", ...wholeFig(t.siteStepsPassed, t.runs), label: "/try walks: every site step passed", note: `${w.when}, ${browsers}, ${deviceWords}; ${t.consoleErrors} console errors.${t.ok !== t.siteStepsPassed ? ` The recording script marked ${wholeWords(t.ok, t.runs)} all ok; ${fmt(t.siteStepsPassed - t.ok)} more passed every site step, marked failed only for /verify's new words.` : ""}${t.siteStepsPassed < t.runs ? ` The run logs say why each of the other ${fmt(t.runs - t.siteStepsPassed)} stopped.` : ""}`, tag: "sandbox", tone: "ok", href: w.href, rec: w.rec }];
  const tile = (key: string, step: string, label: string, extra = "") => {
    const p = st(step);
    if (p?.p50 != null) out.push({ key, fig: secs(p.p50), label, note: `Median of ${p.n}, p95 ${secs(p.p95)}${extra}.`, tag: "sandbox", tone: "", href: w.href, rec: w.rec });
  };
  tile("try-sign-paid", "sign_to_paid_on_screen_ms", "passkey to paid, on screen");
  tile("try-autopay", "autopay_awx_paid_ms", "agent pays alone, to Airwallex PAID", "; PAID by the sandbox's simulation");
  tile("try-refusal", "refusal_ms", "one-cent change to refusal");
  tile("try-verify", "verify_ms", "proof file to verdict on /verify");
  if (t.claude.costMicros && t.runs) out.push({ key: "try-cost", fig: `USD ${(t.claude.costMicros / 1e6 / t.runs).toFixed(4)}`, label: "Claude cost per /try journey", note: `List price; USD ${(t.claude.costMicros / 1e6).toFixed(4)} for ${t.runs}.`, tag: "sandbox", tone: "claude", href: w.href, rec: w.rec });
  return out;
}

/** The recorded /try walks the wall adds up: every series but those out of the band (the WebKit check has a tile of its own). */
export const wallWalks = (): LiveTryRecord[] => liveTryRecords().filter((r) => !NOT_IN_BAND.includes(r.dir));

/** The wall, computed from the records now. */
export function evidenceWall(records: LiveTryRecord[] = wallWalks()): EvidenceWall {
  const w = walks(records);
  const groups: WallGroup[] = [
    { id: "ev-rails", title: "Live on the rails", tiles: rails(w) },
    { id: "ev-forged", title: "Cannot be forged", tiles: forged(w) },
    { id: "ev-ai", title: "AI under control", tiles: ai(w) },
    { id: "ev-attacked", title: "Attacked and broken on purpose", tiles: attacked() },
    { id: "ev-built", title: "Built to last", tiles: built() },
    { id: "ev-quality", title: "Quality and supply chain", tiles: quality() },
    { id: "ev-scale", title: "The public /try, timed", tiles: scale(w) },
    { id: "ev-load", title: "Under load", tiles: underLoad() },
  ].filter((g) => g.tiles.length)
    // 21 Nov (the owner: "every figure shows its date"): each tile's day, the newest of the records it names, unless the
    // tile says its own (a tile whose later record read nothing).
    .map((g) => ({ ...g, tiles: g.tiles.map((t) => ({ ...t, asOf: t.asOf === undefined ? newestDate(t.rec) : t.asOf })) }));
  return {
    what: "/proof's evidence wall: every figure read from the committed record its tile links to. Test money only; what was simulated is said on each tile.",
    made_by: "npm run evidence:wall (scripts/evidence-wall.ts, src/redesign/evidenceWallData.ts)",
    groups,
  };
}

/** The file npm run evidence:wall writes. */
export const evidenceWallFile = (w: EvidenceWall = evidenceWall()): string => `${JSON.stringify(w, null, 2)}\n`;

