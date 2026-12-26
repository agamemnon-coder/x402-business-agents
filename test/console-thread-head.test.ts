// The page's head line, its thread and the two lists say the same of one payment (cloud/src/consolePayment.ts payState,
// ./consoleTrace.ts threadOf and threadWord, ./console.ts invoiceRow): the head reads the thread's own states and decides
// nothing by itself. Every combination of the engine's request, the register's row and the invoice's status, in both languages.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { runPage } from "./support/pageScript.js";

const ORIGIN = "https://app.example", SHA = "ab".repeat(32), DAY = (d: number) => `2026-12-0${d}T10:00:00.000Z`;
const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
interface Said { head: string; steps: string[]; by: string | null; word: string; chip: string; pass: boolean; rows: { b: string; s: string }[] }
const at = (l: "en" | "nl") => runPage<(i: object, rows: object[], o: object, h: object, evs: object[] | null, x: object) => Said>(html,
  `(i,rows,o,h,evs,x)=>{const p=threadOf(i,threadRow(i,rows,o.pr&&o.pr.id),o);HOME_AT={stands:h.stands||{},terms:h.terms||{},half:h.half||[]};
    return {head:payState(i,o.pr||null,!!o.held,null,null,p),steps:p.steps,by:p.by,word:threadWord(p,i),chip:waitChip(i).textContent,pass:!openHold(i,x,o.pr||null),rows:happenedOf(i,evs,{...x,proposal:o.pr||null})}}`,
  { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": l, "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "acme" }) } });
const L = { en: at("en"), nl: at("nl") };
const inv = (status: string, o: object = {}) => ({ id: "AP-1", status, vendor: "Bergtex", invoice_no: "BTX-1", currency: "EUR", total: "10.00", received_at: DAY(1), findings: [], proposal_id: "P-1", status_words: "Waits for the CFO's Face ID", unsettled: [], ...o });
const row = (status: string) => ({ id: "t1", at: DAY(4), direction: "out", amount: "10.00", currency: "EUR", moved: status === "PAID" || status === "SENT", status, invoice: { ap_id: "AP-1" }, approval: { required: true, decision: "APPROVED", method: "passkey", proposal_id: "P-1", terms_sha256: SHA, approved_at: DAY(3) }, booking: { entry_ids: [], booked: null }, proof: null });
const pr = (status: string, signed: boolean, o: object = {}) => ({ id: "P-1", status, terms_sha256: SHA, ...(signed ? { signed_note: { amount: "10.00" } } : {}), ...o });
const say = (l: "en" | "nl", i: object, rows: object[] = [], o: object = {}, h: object = {}, evs: object[] | null = null, x: object = {}) => L[l](i, rows, o, h, evs, x);

/** What a sentence claims, in either language. */
const CLAIM = {
  waits: /waits for face id\.|wacht op face id\.|a second person signs next|wacht op een handtekening|tweede persoon tekent hierna/i,
  sent: /waiting for the bank|wacht op de bank/i,
  paid: /^paid|^the bank paid it|^betaald|^de bank betaalde hem\./i,
  nothing: /nothing is paid|er is niets betaald/i,
  back: /sent the money back|stuurde het geld terug/i,
  signed: /^signed|^getekend/i,
};

const UE = "Unknown. Look at the bank before you pay this another way.", UN = "Onbekend. Kijk bij de bank voor je dit op een andere manier betaalt.";

describe("the head line, the thread and the lists", () => {
  for (const l of ["en", "nl"] as const) it(`say the same for every state (${l})`, () => {
    const bad: string[] = []; let seen = 0;
    for (const p of [null, "PENDING_APPROVAL", "APPROVED", "EXECUTING", "EXECUTED", "FAILED", "REJECTED", "EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL"]) for (const signed of [true, false]) for (const x of [null, "SUBMITTING", "IN_APPROVAL", "SENT", "PAID", "FAILED", "CANCELLED", "REFUSED"])
      for (const s of ["ready", "waiting_cfo", "needs_review", "needs_vendor", "blocked", "rejected", "paid"]) for (const was of [true, false]) for (const extra of [{}, { copy_held: true }, { supplier_collects: true }, { payee_frozen: true }, { cosigned_by: ["k"] }, { kind: "bank_file_payment" }]) {
        if (p === "PENDING_APPROVAL" && signed || s === "ready" && p) continue; seen++;
        const got = say(l, inv(s, { ...(s === "ready" ? { proposal_id: null } : {}), ...(was || s === "paid" ? { paid_at: DAY(4) } : {}) }), x ? [row(x)] : [], { pr: p && pr(p, signed, extra) }), [, check, sign, paid] = got.steps;
        const is = (k: keyof typeof CLAIM) => CLAIM[k].test(got.head), wrong = (why: string) => bad.push(`${why}: ${p}${signed ? " signed" : ""} ${JSON.stringify(extra)}, row ${x}, ${s}${was ? ", paid before" : ""} -> ${got.steps.join(" ")} | ${got.word} | ${got.head}`);
        if (!got.head || /undefined|null|\{/.test(got.head)) wrong("no sentence");
        if (is("waits") !== (sign === "wait")) wrong("waits for a signature");
        if (is("sent") && paid !== "bank" || paid === "bank" && check !== "held" && !is("sent")) wrong("sent to the bank");
        if (is("paid") !== (paid === "done")) wrong("paid");
        if (is("back") !== (paid === "back")) wrong("came back");
        if (is("nothing") && paid !== "next") wrong("nothing is paid");
        if (is("signed") && !(sign === "done" && got.by === "you")) wrong("signed");
        if (paid === "unknown" && sign === "done" && ![UE, UN].includes(got.head)) wrong("unknown, and the head says something else");
        if (/face id/i.test(got.word)) wrong("a list's word that waits for Face ID");
      }
    expect(seen).toBeGreaterThan(5000); expect([bad.length, ...bad.slice(0, 8)]).toEqual([0]);
  });
  it("another request may have paid it, or this one after its time: head, thread and both lists say unknown", () => {
    const bad: string[] = []; let seen = 0;
    const AGAIN = [null, { state: "unknown" }, { state: "mismatch" }, { state: "expired" }, { state: "not_started" }, ...["stopped", "dead"].flatMap((state) => ["eur_floor", "payee_changed", "quote", "terms_changed", "already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"].map((check) => ({ state, check, by: "person" })))];
    const OPEN = [[], undefined, [{ proposal_id: "P-1", why: "unread" }], [{ proposal_id: "P-1", why: "sent" }], [{ proposal_id: "P-0", why: "sent" }], [{ proposal_id: "P-0", why: "another" }]];
    for (const l of ["en", "nl"] as const) for (const p of [null, "PENDING_APPROVAL", "APPROVED", "EXECUTING", "FAILED", "EXPIRED", "SUPERSEDED", "REJECTED"]) for (const again of p ? AGAIN : [null]) for (const unsettled of OPEN) for (const x of [null, "SENT", "PAID", "FAILED"]) for (const s of ["ready", "waiting_cfo", "needs_review", "rejected"]) for (const home of [{ terms: { "AP-1": SHA } }, { terms: { "AP-1": SHA }, half: ["AP-1"] }, {}]) {
      if (s === "ready" && p) continue; seen++;
      const o = p ? { pr: pr(p, p !== "PENDING_APPROVAL" && p !== "REJECTED", again ? { again } : {}) } : { asks: !!home.terms };
      const got = say(l, inv(s, { unsettled, ...(s === "ready" ? { proposal_id: null } : {}) }), x ? [row(x)] : [], o, home), paid = got.steps[3], word = l === "en" ? "Unknown" : "Onbekend";
      const other = again && "check" in again && again.state === "dead" && ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"].includes(again.check!);
      const open = !unsettled || unsettled.some((q) => !(p && q.why === "unread")) || other || again && ["unknown", "mismatch"].includes(again.state);
      if (!open) continue;
      const wrong = (why: string) => bad.push(`${why}: ${p} ${JSON.stringify(again)} ${JSON.stringify(unsettled)}, row ${x}, ${s} -> ${got.steps.join(" ")} | ${got.word} | ${got.chip} | ${got.head}`);
      if (["next", "failed", "back"].includes(paid!) || got.steps[2] === "wait") wrong("the thread");
      if (paid === "unknown" && got.head !== (l === "en" ? UE : UN)) wrong("the head");
      if (paid === "unknown" && got.word !== word) wrong("the supplier's list");
      if (!unsettled || unsettled.some((q) => q.why !== "unread")) if (got.chip !== word) wrong("the invoices' list");
    }
    expect(seen).toBeGreaterThan(5000); expect([bad.length, ...bad.slice(0, 8)]).toEqual([0]);
  });
  it("at the bank: head, thread and both lists say it is on its way; only sent, with no word from the bank, stays unknown", () => {
    const go = { en: ["Sent, waiting for the bank.", "At the bank", "On its way"], nl: ["Verzonden, wacht op de bank.", "Bij de bank", "Onderweg"] };
    for (const l of ["en", "nl"] as const) for (const x of ["SENT", "IN_APPROVAL", "PROCESSING"]) for (const stand of ["signed", "alone", "running"]) {
      const at = (why: string, q = "P-1", s = stand) => say(l, inv("waiting_cfo", { unsettled: [{ proposal_id: q, why }] }), [row(x)], { pr: pr("EXECUTED", true) }, { stands: { "AP-1": s } });
      const a = at("out"); expect([a.head, a.word], `${x} ${stand}`).toEqual(go[l].slice(0, 2)); expect(a.steps[3]).toBe("bank"); expect(a.chip).not.toMatch(/unknown|onbekend/i); expect(a.chip.toLowerCase()).toContain(go[l][2]!.toLowerCase());
      for (const b of [at("out", "P-0"), at("another"), at("sent"), at("out", "P-1", "unfinished")]) expect(b.chip).toMatch(/unknown|onbekend|may have been paid|kan al betaald/i);
    }
  });
  it("a file for the company's own bank keeps its own exact state; another request beside it does not", () => {
    const at = (q: string) => say("en", inv("waiting_cfo", { own_bank: { state: "filed" }, unsettled: [{ proposal_id: q, why: "sent" }] }), [], { pr: pr("EXECUTED", true, { kind: "bank_file_payment" }) });
    expect(at("P-1").head).toMatch(/file/i); expect(at("P-1").word).toMatch(/file/i); expect([at("P-0").head, at("P-0").word, at("P-0").steps[3]]).toEqual([UE, "Unknown", "unknown"]);
  });
  it("without this payment's row nothing is said to be sent, and a file that was never made is not ready", () => {
    for (const status of ["EXECUTING", "EXECUTED"]) for (const kind of ["invoice_payment", "bank_file_payment"]) {
      const i = inv("waiting_cfo"), o = { pr: pr(status, true, { kind }) };
      expect([say("en", i, [], o).head, say("nl", i, [], o).head]).toEqual([UE, UN]);
    }
    expect(say("en", inv("waiting_cfo"), [row("SENT")], { pr: pr("EXECUTED", true) }).head).toBe("Sent, waiting for the bank.");
  });
  it("a request that new terms replaced is over, in the head and in the list", () => {
    const [a, b] = (["en", "nl"] as const).map((l) => say(l, inv("waiting_cfo"), [], { pr: pr("SUPERSEDED", false) }));
    expect([a!.head, a!.word, b!.word]).toEqual(["This request to sign is over. Nobody can sign it now.", "Request over", "Verzoek voorbij"]);
  });
  it("money that came back is told as that, with what to do next: never as if a person had refused it", () => {
    for (const [s, next] of [["needs_review", /still open: check the account with your supplier/], ["rejected", /closed\. Ask your supplier/]] as const) {
      const got = say("en", inv(s, { paid_at: DAY(4) }), [row("FAILED")], { pr: pr("EXECUTED", true) }); expect(got.head).toMatch(/^The bank sent the money back\./); expect(got.head).toMatch(next); expect(got.head).not.toMatch(/Rejected|Nothing is paid/);
    }
    const evs = [["ap.received", "AP-1", { status: "ready" }], ["proposal.created", "P-1", {}], ["proposal.approved", "P-1", { method: "passkey" }], ["ap.status", "AP-1", { from: "waiting_cfo", status: "paid" }], ["ap.status", "AP-1", { from: "paid", status: "needs_review" }], ["ap.status", "AP-1", { from: "needs_review", status: "rejected" }]].map(([event, subject, fields], n) => ({ event, subject, fields, ts: DAY(n + 1) }));
    const all = say("en", inv("rejected", { paid_at: DAY(4) }), [row("FAILED")], { pr: pr("EXECUTED", false) }, {}, evs).rows.map((r) => `${r.b}. ${r.s}`).join(" | ");
    expect(all).toMatch(/The bank sent the money back/); expect(all).not.toMatch(/did not pay it|Nothing is paid/);
  });
  it("the card with the reasons does not say again, or otherwise, where the money is", () => {
    const card = runPage<(o: string, i: object) => string>(html, "(outcome,i)=>whyCard({...i,rationale:{outcome,currency:'EUR',amount:'10.00',funding:{balance:'1.00',floor:'0',currency:'EUR'},rail:{method:'LOCAL'},rule:{},approval:null}}).textContent",
      { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "acme" }) } });
    for (const s of ["waiting_cfo", "needs_review", "rejected"]) expect(card("executed", inv(s)), s).not.toMatch(/waiting for the bank/);
    expect(card("failed", inv("needs_review", { paid_at: DAY(4) })), "it was paid, and came back").not.toMatch(/did not pay it|not paid/);
    expect(card("failed", inv("needs_review"))).toMatch(/Why it was not paid.*the bank did not pay it/);
  });
  it("the payment card of money that came back says what to do, and has nothing to press; any other held one says what it said", () => {
    const card = (l: "en" | "nl", status: string, late: boolean) => runPage<(i: object, x: object, late: boolean) => { text: string; buttons: number }>(html,
      "(i,x,late)=>{const read=()=>threadSay(i.id,{look:{x,o:{}}});TH_SAID={id:i.id};if(!late)read();const b=payCard({inv:i,eng:{},write:true,approve:true,owner:true,moved:async()=>{}});if(late){read();b.told()}const n=(e)=>(e.tagName==='BUTTON'?1:0)+[...(e.children||[])].reduce((a,c)=>a+n(c),0);return {text:b.textContent,buttons:n(b)}}",
      { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": l, "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "acme" }) } })(inv("needs_review", { paid_at: status === "back" ? DAY(4) : null, proposal: pr("EXECUTED", true) }), row("FAILED"), late);
    for (const late of [false, true]) {
      expect(card("en", "back", late)).toEqual({ text: expect.stringMatching(/This payment came back\. Call your supplier and check the account number\.$/), buttons: 0 });
      expect(card("nl", "back", late).text).toMatch(/Deze betaling kwam terug\. Bel je leverancier en controleer het rekeningnummer\.$/);
      expect(card("en", "refused", late).text).toMatch(/This invoice cannot be paid yet\. The checks below say why\.$/);
    }
  });
  it("does not say that all checks passed while something holds it", () => {
    const evs = [{ event: "ap.received", subject: "AP-1", fields: { status: "ready" }, ts: DAY(1) }], passed = (i: object, o: object, x: object) => { const g = say("en", i, [], o, {}, evs, x); return [g.pass, g.rows.some((r) => r.b === "All checks passed")]; };
    expect(passed(inv("waiting_cfo"), { pr: pr("PENDING_APPROVAL", false) }, {})).toEqual([true, true]);
    expect(passed(inv("ready"), {}, { same_invoice: { held: true } })).toEqual([false, false]);
    expect(passed(inv("waiting_cfo"), { pr: pr("PENDING_APPROVAL", false) }, { same_invoice: { held: true } })).toEqual([false, false]);
    for (const f of ["copy_held", "supplier_collects", "payee_frozen"]) expect(passed(inv("waiting_cfo"), { pr: pr("PENDING_APPROVAL", false, { [f]: true }) }, {}), f).toEqual([false, false]);
    for (const s of ["needs_review", "needs_vendor", "blocked"]) expect(passed(inv(s), {}, {}), s).toEqual([false, false]);
    expect(passed(inv("paid", { paid_at: DAY(4) }), {}, { same_invoice: { held: true } }), "paid: nothing holds it").toEqual([true, true]);
  });
  it("without an engine: one of two signatures asks for the second, and the invoices' list says it too", () => {
    const i = inv("waiting_cfo"), o = { asks: true, half: true }, home = { terms: { "AP-1": SHA }, half: ["AP-1"] };
    expect([say("en", i, [], o, home), say("nl", i, [], o, home)].map((g) => [g.head, g.word, g.chip])).toEqual([["One person signed. A second person signs next.", "One of two signed", "One of two signed"], ["Een persoon tekende. Een tweede persoon tekent hierna.", "Een van twee getekend", "Een van twee getekend"]]);
    expect(say("en", i, [], { asks: true }, { terms: { "AP-1": SHA } }).chip).toMatch(/Face ID|signature/i);
    expect(say("en", i, [], { stand: "signed" }, { stands: { "AP-1": "signed" } })).toMatchObject({ chip: "Signed, on its way", word: "Signed, on its way", head: "Signed, on its way." });
    // The first screen's record could not be read, or does not have it: nobody knows.
    expect(say("en", i, [], {}, {}).chip).toBe("Unknown");
  });
});
