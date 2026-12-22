// Home's "One invoice, four agents" (22 Dec 2026, the owner: "every invoice gets sorted by all the agents"): one
// recorded run, each agent's decision in its own words, and T:0's part from T:0's own record, said to be another run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_RUN_FILE, invoiceRun, oneInvoice, oneInvoiceHtml, ONE_INVOICE_CSS, WHO_DOES_WHAT, type InvoiceRun } from "../src/redesign/oneInvoice.js";
import { t0Rail } from "../src/redesign/railFacts.js";
import { homePage } from "../src/redesign/home.js";
import { esc } from "../src/redesign/ui.js";

const raw = () => JSON.parse(readFileSync(new URL(`../${INVOICE_RUN_FILE}`, import.meta.url), "utf8")) as InvoiceRun;
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ");

describe("one invoice, four agents", () => {
  const f = oneInvoice()!;
  it("follows one invoice of one run, and quotes the agents, whole", () => {
    const events = raw().events.main, said = (e: string) => events.filter((x) => x.event === e && x.subject === f.id).map((x) => x.fields.reason);
    expect(said("ap.checker_decided")).toContain(f.checker.words); expect(said("ap.coded")).toContain(f.coder.words); expect(said("ap.payer_proposed")).toContain(f.payer.words);
    for (const w of [f.checker.words, f.coder.words, f.payer.words]) { expect(w).not.toContain("…"); expect(oneInvoiceHtml()).toContain(esc(w)); }
    for (const a of [f.checker, f.coder, f.payer]) expect(a.model).toMatch(/^claude-/);
    expect(f.reader.model).toMatch(/^claude-/);
  });

  it("is gone when the run does not show an agent's own decision, or the CFO's passkey", () => {
    const without = (f2: (e: InvoiceRun["events"]["main"][number]) => boolean) => { const r = raw(); r.events.main = r.events.main.filter(f2); return r; };
    for (const e of ["ap.received", "ap.checker_decided", "ap.coded", "ap.payer_proposed", "proposal.approved"]) expect({ e, f: oneInvoice(without((x) => x.event !== e)) }).toEqual({ e, f: null });
    // Purser's code did the step because no AI answered: that is not the agent's decision, so it is not told as one.
    const code = raw(); for (const e of code.events.main) if (e.event === "ap.coded") e.fields.source = "code";
    expect(oneInvoice(code)).toBeNull(); expect(oneInvoiceHtml(oneInvoice(code))).toBe("");
    expect(invoiceRun().ok).toBe(true); const bad = raw(); bad.ok = false; expect(oneInvoice(bad)).toBeNull();
  });

  it("is one sheet of paper with every fact from the record, that takes one mark from each step and ends unsigned", () => {
    const html = oneInvoiceHtml(), sheet = html.slice(html.indexOf('class="oi-stage"'), html.indexOf('<ol class="oi">')), seen = sheet.replace(/aria-label="[^"]*"/, "");
    for (const [n, fact] of [[1, f.supplier], [2, f.number], [3, f.amount], [4, f.coder.account], [5, f.payer.rail]] as const) expect({ n, there: seen.includes(esc(fact)) }).toEqual({ n, there: true });
    // Nothing else is written on it: no figure or word that the record does not hold.
    const words = text(seen).replace(/class="oi-stage">/, "").trim(), known = [f.supplier, f.number, `Due ${f.due.replace(/ \d{4}$/, "")}`, "Total", f.amount, f.coder.account, "VAT", f.payer.rail, f.amount];
    expect(words.replace(/\s/g, "")).toBe(known.join("").replace(/\s/g, ""));
    // One mark for each of the first five steps, in the steps' order; the books' part is another run and leaves none.
    expect([...new Set([...sheet.matchAll(/oi-m(\d)/g)].map((m) => Number(m[1])))].sort()).toEqual([1, 2, 3, 4, 5]);
    expect([...html.matchAll(/<h3>(?:<span[^>]*>)?([^<]+)/g)].map((m) => m[1])).toEqual(["Reader", "Checker", "Coder", "Payer", "You", "T:0"]);
    // Unsigned: the empty rings, and the sheet's name says so.
    expect(sheet).toMatch(/class="oi-ring"[^>]*>(?:<circle r="[\d.]+"\/>){10}/); expect(sheet).toMatch(/aria-label="[^"]*still empty\."/); expect(sheet).not.toMatch(/>[^<]*[Ss]igned/);
  });

  it("stands finished without motion; with it, a mark moves only as far as the page is scrolled", () => {
    const css = ONE_INVOICE_CSS, at = css.indexOf("@supports (timeline-scope: --a) and (animation-timeline: view())"), tied = css.slice(at, css.indexOf("@keyframes", at));
    expect(tied).toContain("prefers-reduced-motion: no-preference"); expect(css.replace(tied, "")).not.toMatch(/animation(?!: none)[\w-]*:/); expect(css).not.toContain("infinite");
    for (let n = 1; n <= 5; n++) { expect(tied).toContain(`nth-child(${n}) { view-timeline-name: --oi-${n}; }`); expect(tied).toMatch(new RegExp(`\\.oi-m${n}[^}]*animation-timeline: --oi-${n};`)); }
  });

  it("says who does what, and what the agents left to a person", () => {
    const t = text(oneInvoiceHtml());
    expect(t).toContain(WHO_DOES_WHAT); expect(WHO_DOES_WHAT).toBe("AI does the work. Code checks the rules. You sign.");
    expect(t).not.toMatch(/only a fallback|just a fallback|encrypt/i);
    if (f.coder.vatOpen) expect(t).toMatch(/VAT code: left for a person/);
    // The words themselves stand folded; the results, and what the Coder left open, in sight.
    const open = oneInvoiceHtml().replace(/<details[\s\S]*?<\/details>/g, ""); for (const w of [f.checker.words, f.coder.words, f.payer.words]) expect(open).not.toContain(esc(w));
    expect(open).toContain("VAT code: left for a person"); expect(open).toContain("From another run"); expect(oneInvoiceHtml()).toContain("<summary>In their own words</summary>");
    expect(t).toMatch(/When no AI answers, Purser's code takes over and says so/); expect(open).toMatch(/test money/i);
    // T:0's part is another run, and says so.
    const l = t0Rail()!; expect(t).toContain(`${l.entries} entries`); expect(t).toMatch(/another run/i);
    for (const href of ["/books", "/agents/"]) expect(oneInvoiceHtml()).toContain(`href="${href}`);
    expect(homePage()).toContain(oneInvoiceHtml());
  });
});
