// The Support agent's store and steps (22 Dec 2026, src/company/support.ts): the owner pastes a question; code answers it from
// Purser's public pages with the page beside it, or says that no page does. The question itself is not kept. No model.
//
// Stored: a case (company_cases: which of two kinds, when it came and its term; not whose it is or what it said) and
// questions the owner kept for the site's answer pages (company_ideas: without names, sealed, 180 days).
import { retrieve, screenQuestion } from "../../cloud/src/ask/core.js";
import { ASK_PACK } from "../../cloud/src/ask/pack.gen.js";
import own from "../../docs/evidence/company-answers.json" with { type: "json" };
import type { Item, SupportRead } from "../../src/company/api.js";
import { answer, caseDue, caseItem, caseOf, dutchWords, ideaCutoff, ideaRefusal, questionsIn, type Case, type CaseKind, type SupportPage } from "../../src/company/support.js";
import { DAY_MS } from "../../src/company/when.js";
import type { Sender } from "../../src/growth/rules.js";
import type { Sql } from "./core.js";
import { newId, Refused } from "./growthDesk.js";
import type { PilotSealer } from "./pilotSeal.js";
import { openRow, sealRow } from "./sealedRows.js";

const OWN = own.pages as unknown as SupportPage[], EN: SupportPage[] = [...OWN.filter((p) => p.lang === "en"), ...ASK_PACK.map((c) => ({ ...c, lang: "en" as const }))], NL = OWN.filter((p) => p.lang === "nl");
/** A Dutch question looks in the Dutch pages by its own words, then in the English ones. */
const find = (words: string, lang: "en" | "nl", asked: string): SupportPage[] => [...(lang === "nl" ? retrieve(dutchWords(asked).join(" "), 1, NL) : []), ...retrieve(words, 3, EN)] as SupportPage[];
const CASE_DAYS = 365, IDEAS_MAX = 50;

export class SupportDesk {
  constructor(private readonly sql: Sql, private readonly o: { now: () => Date; sealer: PilotSealer; sender: Sender }) {
    sql.exec("CREATE TABLE IF NOT EXISTS company_cases (id TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, done_at INTEGER)");
    sql.exec("CREATE TABLE IF NOT EXISTS company_ideas (id TEXT PRIMARY KEY, at INTEGER NOT NULL, sealed TEXT NOT NULL)");
  }
  private t(): number { return this.o.now().getTime(); }

  /** What somebody wrote, read once: a case, or an answer for each question in it. Nothing of the words is stored. */
  read(text: string, name = ""): SupportRead {
    const kind = caseOf(text);
    if (kind) return { case: { kind, due: new Date(this.open(kind).due).toISOString() }, answers: [] };
    return { case: null, answers: questionsIn(text).filter((q) => screenQuestion(q).ok).map((q) => answer(q, (w, l) => find(w, l, q), this.o.sender, name)) };
  }
  /** One open case of a kind per moment: the same paste twice within the hour is one case, with the first one's clock. */
  private open(kind: CaseKind): Case {
    const t = this.t(), had = this.cases().find((c) => c.kind === kind && t - c.at < 3_600_000);
    if (had) return had;
    const id = newId("CA");
    this.sql.exec("INSERT INTO company_cases (id, kind, at, done_at) VALUES (?, ?, ?, NULL)", id, kind, t);
    return { id, kind, at: t, due: caseDue(kind, t) };
  }
  private cases(): Case[] { return (this.sql.exec("SELECT id, kind, at FROM company_cases WHERE done_at IS NULL ORDER BY at").toArray() as { id: string; kind: CaseKind; at: number }[]).map((c) => ({ ...c, due: caseDue(c.kind, c.at) })); }
  items(): Item[] { return this.cases().map(caseItem); }
  done(id: string): boolean {
    if (!this.cases().some((c) => c.id === id)) return false;
    this.sql.exec("UPDATE company_cases SET done_at = ? WHERE id = ?", this.t(), id);
    return true;
  }

  async ideas(): Promise<{ id: string; question: string }[]> {
    const out: { id: string; question: string }[] = [];
    for (const r of this.sql.exec("SELECT id, sealed FROM company_ideas ORDER BY at DESC, rowid DESC").toArray() as { id: string; sealed: string }[]) { const q = await openRow<string>(this.o.sealer, r.sealed, "company_ideas", r.id); if (q) out.push({ id: r.id, question: q }); }
    return out;
  }
  async keep(question: string, names: readonly string[], lang: "en" | "nl"): Promise<void> {
    if (!this.o.sealer.on) throw new Refused(409, "Set PILOT_SEAL_KEY first. Questions are stored only sealed.", { code: "seal_key_missing" });
    const no = ideaRefusal(question, names);
    if (no) throw new Refused(400, no[lang]);
    const had = await this.ideas();
    if (had.some((i) => i.question.toLowerCase() === question.toLowerCase())) return;
    if (had.length >= IDEAS_MAX) throw new Refused(409, lang === "nl" ? "Er liggen al 50 vragen. Haal er eerst een weg." : "There are 50 questions already. Remove one first.");
    const id = newId("QU"), sealed = await sealRow(this.o.sealer, question, "company_ideas", id);
    this.sql.exec("INSERT INTO company_ideas (id, at, sealed) VALUES (?, ?, ?)", id, this.t(), sealed);
  }
  drop(id: string): void { this.sql.exec("DELETE FROM company_ideas WHERE id = ?", id); }
  prune(): void {
    this.sql.exec("DELETE FROM company_ideas WHERE at < ?", ideaCutoff(this.t()));
    // An open case is never pruned: its clock runs until the owner says it is handled.
    this.sql.exec("DELETE FROM company_cases WHERE done_at IS NOT NULL AND done_at < ?", this.t() - CASE_DAYS * DAY_MS);
  }
}
