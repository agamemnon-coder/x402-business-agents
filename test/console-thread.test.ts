// The six steps of a payment in the portal (cloud/src/consoleTrace.ts threadOf, 24 Dec 2026): what each record says, step
// by step, and nothing a later step would let the page guess. And the Suppliers pages that show it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { THREAD_STEPS } from "../src/ui/threadLook.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer } from "./support/pageScript.js";

const ORIGIN = "https://app.example";
const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
const open = <F>(expose: string, lang: "en" | "nl" = "en", answer?: (m: string, path: string) => PageAnswer | undefined): F => runPage<F>(html, expose, { origin: ORIGIN, meta: "purser-cloud", answer, stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) } });
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
interface P { steps: string[]; by: string | null; sha: string | null; part?: boolean; yours?: boolean }
const api = open<{ of(i: object, x: object | null, o?: object): P; words: { en: Record<string, unknown>; nl: Record<string, unknown> }; T: { seal(p: P): string; name(p: P, i: number, w: unknown): string } }>("({of:threadOf,words:{en:TC_W.en.th,nl:TC_W.nl.th},T:PurserThread})");
const sha = "ab".repeat(32);
const moved = (o: object = {}, a: object = {}) => ({ moved: true, direction: "out", invoice: { ap_id: "AP-1" }, approval: { required: true, decision: "APPROVED", method: "passkey", proposal_id: "P-1", terms_sha256: sha, ...a }, booking: { entry_ids: [4], booked: "-10.00" }, proof: "tr_1", ...o });
const inv = (status: string, o: object = {}) => ({ id: "AP-1", status, unsettled: [], ...o });
/** The engine has a request of it that waits for a signature. */
const ASKED = { id: "P-1", status: "PENDING_APPROVAL", terms_sha256: sha };
const steps = (i: object, x: object | null = null, o?: object) => api.of(i, x, o).steps.join(" ");

describe("each step says what its own record says", () => {
  it("before a signature", () => {
    expect(steps(inv("ready"))).toBe("done done next next next next");
    expect(steps(inv("waiting_cfo"), null, { pr: ASKED })).toBe("done done wait next next next");
    expect(steps(inv("waiting_cfo")), "its status alone does not say that nobody signed").toBe("done done unknown unknown unknown unknown");
    for (const s of ["needs_review", "needs_vendor", "blocked"]) expect(steps(inv(s))).toBe("done held next next next next");
    expect(steps(inv("waiting_cfo"), null, { pr: ASKED, held: true }), "held as a possible copy").toBe("done held next next next next");
    expect(steps(inv("something_new")), "a status this page does not know").toBe("done unknown unknown unknown unknown unknown");
  });
  it("a refusal by the checks, or by the person who was asked to sign", () => {
    expect(steps(inv("rejected"))).toBe("done refused next next next next");
    const no = { pr: { id: "P-1", status: "REJECTED", terms_sha256: sha } };
    expect(steps(inv("rejected", { proposal_id: "P-1" }), null, no)).toBe("done done refused next next next");
    expect(steps(inv("rejected", { proposal_id: "P-1" })), "a request it could not read says nothing of who refused").toBe("done refused unknown unknown unknown unknown");
    expect(api.of(inv("rejected", { proposal_id: "P-1" }), null, no).sha, "nobody signed: no pattern to break").toBeNull();
  });
  it("a person's no, and a request taken back: neither is a signature, and a hold that stands is still a hold", () => {
    const w = (as: string) => ({ as, by: "Ann", at: "2026-12-05T10:00:00Z", proposal_id: "P-1", closed: as === "no" });
    expect(steps(inv("rejected"), null, { withdrawn: w("no") }), "the checks had passed: the no was at the signature").toBe("done done refused next next next");
    expect(steps(inv("ready", { withdrawn: w("take_back") }))).toBe("done done next next next next");
    expect(steps(inv("needs_review"), null, { withdrawn: w("take_back") })).toBe("done held next next next next");
    expect(steps(inv("paid"), moved(), { withdrawn: w("take_back") }), "paid since").toBe("done done done done done done");
  });
  it("paid, booked and proved, each from the register", () => {
    expect(steps(inv("paid"), moved())).toBe("done done done done done done");
    expect(steps(inv("paid"), moved({ booking: { entry_ids: [], booked: null } }))).toBe("done done done done next done");
    expect(steps(inv("paid"), moved({ proof: null }))).toBe("done done done done done next");
  });
  it("paid, and not in the register it could read: unknown, never unpaid and never signed", () => {
    const p = api.of(inv("paid"), null);
    expect([p.steps.join(" "), p.by, api.T.seal(p)]).toEqual(["done done done done unknown unknown", null, "unknown"]);
  });
  it("signed only by a passkey over terms it can name", () => {
    const by = (a: object) => { const p = api.of(inv("paid"), moved({}, a)); return [p.by, api.T.seal(p), api.T.name(p, 2, api.words.en)]; };
    expect(by({})).toEqual(["you", "signed", "Signed"]);
    expect(by({ required: false, method: "within_limit" })).toEqual(["alone", "alone", "In your limit"]);
    expect(by({ method: "chat" })).toEqual(["other", "alone", "Approval"]);
    expect(by({ terms_sha256: null })).toEqual(["other", "alone", "Approval"]);
    expect(by({ decision: null, method: null })).toEqual([null, "unknown", "Approval"]);
    expect(api.of(inv("paid"), moved({}, { method: "chat" })).sha, "no pattern without a signature").toBeNull();
  });
  it("signed, and not yet through the bank", () => {
    const pr = (status: string, o: object = {}) => ({ id: "P-1", status, terms_sha256: sha, signed_note: { x: 1 }, ...o });
    expect(steps(inv("waiting_cfo"), null, { pr: pr("APPROVED") })).toBe("done done done next next next");
    expect(steps(inv("waiting_cfo"), null, { pr: pr("EXECUTING") }), "its row was not read").toBe("done done done unknown next next");
    expect(steps(inv("waiting_cfo"), null, { pr: pr("FAILED") }), "nobody knows whether it was paid").toBe("done done done unknown next next");
    expect(api.of(inv("waiting_cfo"), null, { pr: pr("APPROVED", { signed_note: null }) }).by).toBeNull();
  });
  it("sent and not settled, from the register alone", () => {
    const row = (status: string) => moved({ moved: false, status, booking: { entry_ids: [], booked: null }, proof: null });
    expect(steps(inv("waiting_cfo"), row("SENT"))).toBe("done done done bank next next");
    expect(steps(inv("waiting_cfo"), row("SUBMITTING")), "a lost answer looks the same").toBe("done done done unknown next next");
    expect(steps(inv("waiting_cfo"), row("SUBMITTING"), { pr: { ...ASKED, status: "EXECUTING" } })).toBe("done done done bank next next");
    expect(steps(inv("waiting_cfo"), row("FAILED"))).toBe("done done done failed next next");
    expect(steps(inv("waiting_cfo"), row("FAILED"), { pr: { id: "P-1", status: "FAILED", terms_sha256: sha, signed_note: {}, again: { state: "unknown" } } }), "the engine does not know").toBe("done done done unknown next next");
  });
  it("one of two signatures, and a reader who may not sign, are not told You sign", () => {
    const pr = { id: "P-1", status: "PENDING", terms_sha256: sha, cosigned_by: ["k1"] }, p = api.of(inv("waiting_cfo"), null, { pr });
    expect([p.part, api.T.seal(p), api.T.name(p, 2, api.words.en), api.T.name(p, 2, api.words.nl)]).toEqual([true, "half", "One of two signed", "Een van twee getekend"]);
    expect(api.T.name(api.of(inv("waiting_cfo"), null, { pr: ASKED, signer: false }), 2, api.words.nl)).toBe("Te tekenen");
    expect(api.T.name(api.of(inv("waiting_cfo"), null, { pr: ASKED, signer: true }), 2, api.words.nl)).toBe("Jij tekent");
  });
  it("has the same words in both languages", () => {
    expect(Object.keys(api.words.nl)).toEqual(Object.keys(api.words.en));
    for (const l of ["en", "nl"] as const) expect((api.words[l].steps as string[]).length).toBe(THREAD_STEPS.length);
  });
});

describe("the Suppliers page", () => {
  const NAME = "<img src=x onerror=alert(1)> B.V.", ok = (json: unknown): PageAnswer => ({ status: 200, json });
  const items = [
    { name: "Bergtex Textil GmbH", on_file: true, vendor_id: "ben_2", status: "active", invoices: 3, held: 1, paid: 2, unreadable_totals: 0, listed: null, totals: [{ currency: "EUR", cents: 185000 }], last_invoice: { invoice_id: "AP-3", invoice_no: "BTX-3", received_at: "2026-12-24T10:00:00Z" } },
    { name: NAME, on_file: false, vendor_id: null, status: "not_on_file", invoices: 1, held: 1, paid: 0, unreadable_totals: 0, listed: null, totals: [], last_invoice: null },
  ];
  const invoices = [{ id: "AP-1", unsettled: [], vendor: "Bergtex Textil GmbH", invoice_no: "BTX-1", status: "paid", currency: "EUR", total: "10.00", received_at: "2026-12-01T10:00:00Z" }, { id: "AP-2", unsettled: [], vendor: "bergtex textil gmbh ", invoice_no: "BTX-2", status: "paid", currency: "EUR", total: "20.00", received_at: "2026-12-02T10:00:00Z" }, { id: "AP-3", unsettled: [], vendor: "Bergtex Textil GmbH", invoice_no: "BTX-3", status: "needs_review", currency: "EUR", total: "30.00", received_at: "2026-12-24T10:00:00Z" }];
  const page = async (hash: string, lang: "en" | "nl" = "en", o: { cursor?: string } = {}) => {
    const v = open<{ view: FakeElement; to(h: string): void }>("({view:view(),to:(h)=>{location.hash=h;route()}})", lang, (_m, path) => path === "/v1/me" ? ok({ kind: "session", role: "owner", scopes: ["read", "admin"], tenant: { slug: "acme", name: "Acme", language: lang }, user: { id: "u1", display_name: "Owner" } })
      : path === "/v1/suppliers/summary" ? ok({ items, total: 2, listed: 0, more: false }) : path === "/v1/invoices" ? ok({ items: invoices, next_cursor: o.cursor ?? null }) : path === "/v1/transactions" ? ok({ items: [moved()], next_cursor: null })
      : path === "/v1/engine" ? ok({ passkey: null }) : path === "/v1/engine/payees" ? ok({ on: true, items: [{ beneficiary_id: "ben_2", name: "Bergtex Textil GmbH", iban_last4: "3000", bank: null, no_match: false, not_asked: null }] }) : ok({ items: [], next_cursor: null }));
    v.to(hash); await settle(); return v.view;
  };
  const all = (n: FakeElement, tag: string) => n.descendants().filter((e) => e.tagName === tag);
  it("shows each supplier's payments as seals that open them, newest first, and says the counts in words", async () => {
    const view = await page("#/suppliers"), row = all(view, "tr")[1]!;
    const seals = all(row, "a").filter((a) => a.className === "fr-seal");
    expect(seals.map((a) => a.href)).toEqual(["#/invoices/AP-2", "#/invoices/AP-1"]); // AP-3 was stopped: nothing was paid, so it has no seal
    expect(seals.map((a) => a.getAttribute("aria-label")!)).toEqual(["BTX-2, €20.00: Invoice, Checked, Approval: unknown, Paid, Booked: unknown, Proof: unknown", "BTX-1, €10.00: Invoice, Checked, Signed, Paid, Booked, Proof"]);
    expect(row.textContent).toContain("3\u00a0invoices, 1\u00a0stopped, 2\u00a0paid");
    expect(row.textContent).toContain("On file");
  });
  it("does not choose among invoices it could not read all of", async () => {
    const view = await page("#/suppliers", "en", { cursor: "more" });
    expect(all(view, "a").filter((a) => a.className === "fr-seal")).toEqual([]);
    expect(view.textContent).toContain("3\u00a0invoices, 1\u00a0stopped, 2\u00a0paid");
  });
  it("sets a supplier's name as text", async () => {
    const view = await page("#/suppliers");
    expect(view.textContent).toContain(NAME);
    expect(all(view, "img")).toEqual([]);
    expect(all(view, "tr")[2]!.textContent.split("Not on file")).toHaveLength(2);
  });
  it("counts what it can list, and shows one kind at a press", async () => {
    const view = await page("#/suppliers", "nl"), tabs = all(view, "button").filter((b) => b.hasAttribute("aria-pressed"));
    expect(tabs.map((b) => b.textContent)).toEqual(["Alle2", "Bekend1", "Tegengehouden2"]);
    (tabs[1]!.onclick as () => void)();
    expect([all(view, "tr").length, tabs.map((b) => b.getAttribute("aria-pressed")).join()]).toEqual([2, "false,true,false"]);
  });
  it("lists a supplier's payments on its own page, each a link with its thread and its word", async () => {
    const view = await page("#/suppliers/ben_2"), rows = all(view, "a").filter((a) => a.className === "fr-row");
    expect(rows.map((a) => a.href)).toEqual(["#/invoices/AP-3", "#/invoices/AP-2", "#/invoices/AP-1"]);
    expect(rows.map((a) => /Stopped|Paid/.exec(a.textContent)?.[0])).toEqual(["Stopped", "Paid", "Paid"]);
  });
});

describe("an invoice's own thread", () => {
  const ok = (json: unknown): PageAnswer => ({ status: 200, json }), all = (n: FakeElement, tag: string) => n.descendants().filter((e) => e.tagName === tag);
  const NOTHING = { invoice_no: "BTX-1", vendor: "Bergtex Textil GmbH", currency: "EUR", total: "10.00", received_at: "2026-12-01T10:00:00Z", findings: [] };
  /** The step's words as the page draws them, for one invoice, its register row and its payment request. */
  const card = async (i: object, o: { row?: object | null; pr?: object; step?: string; lang?: "en" | "nl" } = {}) => {
    const it = { ...NOTHING, ...i }, asked: string[] = [];
    const v = open<{ card(i: object, s?: string): Promise<FakeElement>; loc: { hash: string } }>("({card:async(i,s)=>{S={token:'t'};return await threadCard(i,s)},loc:location})", o.lang ?? "en", (m, path) => { asked.push(`${m} ${path}`); return path === "/v1/transactions" ? (o.row === null ? { status: 500, json: { error: "down" } } : ok({ items: o.row ? [o.row] : [], next_cursor: null })) : path === "/v1/me" ? ok({ scopes: ["read", "approve"] }) : path === "/v1/engine/invoices" ? ok({ items: [{ ...it, proposal: o.pr ?? null }] }) : path === "/v1/engine" ? ok({ on: true }) : ok({ proposal: o.pr ?? null, items: [] }); });
    const el = await v.card(it, o.step);
    return { el, asked, tabs: all(el, "button").filter((b) => b.getAttribute("role") === "tab"), panel: el.descendants().find((e) => e.getAttribute("role") === "tabpanel")!, hrefs: all(el, "a").map((a) => a.href) };
  };
  it("opens at the step that needs a person, else at the last step the record holds", async () => {
    const on = async (...a: Parameters<typeof card>) => (await card(...a)).tabs.find((b) => b.getAttribute("aria-selected") === "true")!.dataset.step;
    expect(await on(inv("waiting_cfo"))).toBe("signed");
    expect(await on(inv("needs_review"))).toBe("checked");
    expect(await on(inv("blocked"))).toBe("checked");
    expect(await on(inv("paid"), { row: moved() })).toBe("proof");
    expect(await on(inv("paid"), { row: moved(), step: "booked" }), "its address").toBe("booked");
    expect(await on(inv("paid"), { row: moved(), step: "nonsense" }), "an address with no such step").toBe("proof");
  });
  it("says who said no or took the request back, and when; a name is text", async () => {
    const by = "Ann <b>de Wit</b>", w = (as: string) => ({ as, by, at: "2026-12-05T10:00:00Z", proposal_id: "P-1", closed: as === "no" });
    const said = async (status: string, as: string, lang: "en" | "nl" = "en", by2 = by) => { const c = await card(inv(status, { withdrawn: { ...w(as), by: by2 } }), { lang }); return { ...c, text: c.panel.textContent.replace(/\u00a0/g, " "), on: c.tabs.find((b) => b.getAttribute("aria-selected") === "true")! }; };
    const no = await said("rejected", "no"), back = await said("ready", "take_back");
    expect(no.text).toMatch(/^Ann <b>de Wit<\/b> said no on 5 Dec 2026.*10:00.*Nothing was paid on this request\.$/);
    expect(back.text).toMatch(/^Ann <b>de Wit<\/b> took the request back on 5 Dec 2026.*10:00.*Nobody is asked to sign it now\.$/);
    expect(all(back.panel, "b")).toHaveLength(0);
    expect([back.on.dataset.step, back.on.textContent], "it opens there, and says so in a word").toEqual(["signed", "ApprovalTaken back"]);
    expect(back.el.textContent).not.toMatch(/Nobody has been asked to sign yet/);
    expect((await said("rejected", "no", "nl")).text).toMatch(/zei nee op 5 dec 2026.*Op dit verzoek is niets betaald\.$/);
    expect((await said("ready", "take_back", "nl")).text).toMatch(/nam het verzoek terug op 5 dec 2026.*Nu is niemand gevraagd om te tekenen\.$/);
    expect((await said("ready", "take_back", "en", "")).text, "no name on record").toMatch(/^A person took the request back/);
  });
  it("is one tab stop of six tabs for one named panel", async () => {
    const { tabs, panel } = await card(inv("waiting_cfo"));
    expect([tabs.length, tabs.filter((b) => b.tabIndex === 0).length, new Set(tabs.map((b) => b.getAttribute("aria-controls"))).size]).toEqual([6, 1, 1]);
    expect([panel.id, panel.getAttribute("aria-labelledby")]).toEqual([tabs[0]!.getAttribute("aria-controls"), tabs[2]!.id]);
  });
  it("says of each step only what its record holds", async () => {
    const says = async (step: string, ...[i, o]: Parameters<typeof card>) => (await card(i, { ...o, step })).panel.textContent.replace(/\u00a0/g, " ");
    expect(await says("paid", inv("paid"), { row: moved({ currency: "EUR", amount: "10.00", at: "2026-12-02T10:00:00Z" }) })).toContain("tr_1");
    expect(await says("booked", inv("paid"), { row: moved() })).toContain("Entry 4");
    expect(await says("booked", inv("paid"), { row: null })).toContain("could not");
    expect(await says("signed", inv("paid"), { row: moved({}, { method: "within_limit", required: false }) })).toContain("nobody signed");
    expect(await says("signed", inv("paid"), { row: moved({}, { method: "chat" }) })).not.toMatch(/signed with|passkey over/i);
    expect(await says("signed", inv("paid"), { row: null })).not.toMatch(/passkey over|nobody signed/i);
    for (const s of ["paid", "booked", "proof"]) expect(await says(s, inv("rejected")), s).toContain("stopped before");
    expect(await says("paid", inv("waiting_cfo"), { pr: { id: "P-1", status: "FAILED", terms_sha256: sha, signed_note: {} } })).toMatch(/^Unknown\./);
  });
  it("leaves out of the panel a link to what stands right below it", async () => {
    for (const s of ["waiting_cfo", "blocked"]) expect(all((await card(inv(s))).panel, "a")).toEqual([]);
    expect(all((await card(inv("paid"), { row: moved(), step: "booked" })).panel, "a").map((a) => a.href)).toEqual(["#/books"]);
  });
  it("says that a possible copy is held for the other invoice, not for a signature", async () => {
    const said = (await card({ ...inv("waiting_cfo"), same_invoice: { held: true } })).panel.textContent;
    expect(said).toContain("Another invoice has the same number and total"); expect(said).not.toMatch(/Face ID|signature/);
  });
  it("only reads: it asks for no signature and sends nothing", async () => {
    for (const s of ["waiting_cfo", "paid", "blocked"]) expect((await card(inv(s), { row: moved() })).asked.filter((x) => !x.startsWith("GET "))).toEqual([]);
  });
  it("links only to pages the portal has", async () => {
    const known = new Set([...html.matchAll(/'(\/[a-z-]+)':[a-zA-Z]+View/g)].map((m) => m[1]!));
    const seen: string[] = [];
    for (const step of THREAD_STEPS) for (const s of ["paid", "waiting_cfo", "needs_review"]) seen.push(...(await card(inv(s), { row: s === "paid" ? moved() : undefined, step })).hrefs);
    expect(seen).toContain("#/transactions?invoice=AP-1"); expect(seen).toContain("#/books");
    for (const h of seen) expect(known.has(h.slice(1).split("?")[0]!) || /^#(as-received|pay|checks|note)$/.test(h), h).toBe(true);
  });
  it("has an address for each step, on the invoice's own page", () => {
    const m = /const m=(\/\^.*?\$\/)\.exec\(path\);\s*if\(m\)\{await invoiceView\(decodeURIComponent\(m\[1\]\),m\[2\]\);FAST\.near\.clear\(\);return navCountOnce\(\)\}/.exec(html)!;
    const at = new RegExp(m[1]!.slice(1, -1));
    for (const s of THREAD_STEPS) expect(at.exec(`/invoices/AP-1/${s}`)!.slice(1)).toEqual(["AP-1", s]);
    expect(at.exec("/invoices/AP-1")!.slice(1)).toEqual(["AP-1", undefined]);
    expect(at.exec("/invoices/AP-1/paid/x")).toBeNull();
  });
});

describe("the invoice's page says a thing once, and loses none", () => {
  const ok = (json: unknown): PageAnswer => ({ status: 200, json });
  const src = readFileSync(new URL("../cloud/src/consolePayment.ts", import.meta.url), "utf8"), body = src.slice(src.indexOf("function happenedOf("), src.indexOf("function happenedCard("));
  const ts = (n: number) => `2026-12-0${n}T10:00:00Z`, ev = (n: number, event: string, subject: string, fields: object = {}) => ({ seq: n, ts: ts(n), event, subject, fields });
  const EVENTS = [ev(1, "ap.received", "AP-1", { status: "ready", source: "email" }), ev(2, "ap.corrected", "AP-1", { fields: "total" }), ev(3, "ap.hold_cleared", "AP-1"), ev(4, "proposal.created", "P-1"), ev(5, "proposal.approved", "P-1", { method: "passkey" }), ev(6, "proposal.executed", "P-1", { status: "SENT" }), ev(7, "ap.status", "AP-1", { status: "paid" }), ev(8, "ap.booking_refused", "AP-1")];
  const dossier = { payment: { status: "EXECUTED", currency: "EUR", amount: "10.00", payee: "Bergtex Textil GmbH" }, checks: { invoices: [{ id: "AP-1", invoice_no: "BTX-1", vendor: "Bergtex Textil GmbH", currency: "EUR", total: "10.00", read_by: "parser", mail_auth: "pass", findings: [] }] }, approvals: [{ decision: "APPROVED", approver: "Owner", at: ts(5), passkeys: [{ label: "Phone" }] }], signature: { verifies: true }, policy: { at_approval: { version: 3, values: {} } }, rail: { transfers: [{ status: "PAID" }] }, audit: { rows: [] } };
  const page = async (lang: "en" | "nl" = "en", o: object = {}, engine = true) => {
    const i = { id: "AP-1", invoice_no: "BTX-1", vendor: "Bergtex Textil GmbH", currency: "EUR", total: "10.00", received_at: ts(1), findings: [], status: "paid", paid_at: ts(7), proposal_id: "P-1", ...o };
    const v = open<{ view: FakeElement; to(h: string): void; rows(e: object[]): { b: string; s: string }[]; lines(d: object): [string, string][]; since: string }>("({view:view(),to:(h)=>{location.hash=h;route()},rows:(e)=>happenedOf(" + JSON.stringify(i) + ",e,{...(" + JSON.stringify(i) + "),proposal:null,bank:null}),lines:(d)=>dossierLines(d,t,ma,day),since:t('cs.inv.booked_since',{day:day('2026-12-01')})})", lang, (_m, path) => ok(
      path === "/v1/me" ? { kind: "session", role: "owner", scopes: ["read", "approve", "admin"], tenant: { name: "Acme" } } : path === "/v1/invoices/AP-1" ? i : path === "/v1/engine" ? { on: true, emergency_stop: { on: false }, alarm_pause: null } : path === "/v1/engine/invoices" ? { items: engine ? [i] : [] } : path === "/v1/transactions" ? { items: [moved()], next_cursor: null }
        : /\/journal$/.test(path) ? { items: [{ entry_id: 3, source_key: "ap-accrual|AP-1", posting_date: "2026-12-01", description: "Invoice", lines: [] }] } : path === "/v1/engine/events" ? { items: EVENTS, next: 0 } : /\/dossier$/.test(path) ? { dossier } : { items: [], next_cursor: null, airwallex: { on: false } }));
    v.to("#/invoices/AP-1"); await settle(); await settle();
    const kids = v.view.children, thread = kids.find((k) => k.id === "thread"), fold = kids.find((k) => k.classList.contains("inv-rest"));
    return { v, kids, thread: thread!, fold: fold! };
  };
  it("knows the step of every sentence that What happened can say", () => {
    const step = open<(b: string, i: object) => string | null>("(b,i)=>stepOf(b,i)");
    for (const m of body.matchAll(/add\((?:at|[\w.]+),(pmw|obw)\('(\w*[a-z])'/g)) {
      const said = open<(k: string) => string>(`(k)=>${m[1]}(k,{who:'Ann',where:'.',status:'x'})`)(m[2]!);
      expect(THREAD_STEPS, `${m[1]} ${m[2]}: ${said}`).toContain(step(said, {}));
    }
    const bank = open<string[]>("[...['h_paid','h_not_paid'].map((k)=>obw(k)),...['filed','pending','booked','returned','check','confirmed','unpaid'].map((state)=>obState({state,on:'2026-12-03'}))]");
    for (const said of bank) expect(step(said, {}), said).toBe("paid");
    const no = open<string[]>("[pmw('no'),pmw('no_pay')]");
    for (const said of no) expect([step(said, {}), step(said, { proposal_id: "P-1" })], said).toEqual(["checked", "signed"]);
    expect(step("Something this page never says", {}), "only in the whole record").toBeNull();
  });
  for (const lang of ["en", "nl"] as const) it(`shows every audit fact it showed before (${lang})`, async () => {
    const { v, thread, fold } = await page(lang), clean = (s: string) => s.replace(/\u00a0/g, " "), steps = clean(thread.textContent), all = clean(fold.textContent), rows = v.rows(EVENTS);
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(steps, "since when the bill itself is in the books").toContain(clean(v.since));
    for (const r of rows) for (const s of [r.b, r.s]) { expect(steps, "in its step").toContain(clean(s)); expect(all, "on record").toContain(clean(s)); }
    for (const [label, said] of v.lines(dossier)) { expect(all).toContain(clean(label)); expect(all).toContain(clean(said)); }
  });
  it("keeps the record behind one closed line at the end, and nothing of it beside the thread", async () => {
    const { kids, fold } = await page();
    expect(kids.at(-1)).toBe(fold);
    expect(fold.children[0]!.textContent).toBe("Everything on record");
    const before = kids.slice(0, -1).map((k) => k.textContent).join("\n");
    expect(before).not.toMatch(/What happened|Why it was paid or held/);
    expect(kids.filter((k) => k.id === "thread")).toHaveLength(1);
  });
  it("while it waits, the reason it needs a person joins the step's sentence; a hold is told once", async () => {
    const box = open<(k: string, says: string, wait: boolean) => FakeElement>("(k,says,wait)=>{const b=el('div','');TH_SAID={id:'AP-1',rows:[{at:'2026-12-05T10:00:00Z',b:pmw(k==='signed'?'ask':'found'),s:'It is above your limit.',bad:false}]};stepMore(b,k,{id:'AP-1'},says,wait);return b}");
    const wait = box("signed", "Exactly 10 to Bergtex.", true), held = box("checked", "It is above your limit. Nothing is paid while it is held.", false);
    expect([wait.textContent, wait.classList.contains("tc-in")]).toEqual([" It is above your limit.", true]);
    expect(held.textContent).toBe("5 Dec, 10:00Purser stopped it");
  });
  it("what a person said of the request is told once in its step: a sentence of its own, not a row beside it", () => {
    const words = "const wdw=(k)=>({h_no:'{who} said: do not pay this',h_back:'{who} took the payment request back',h_open:'{who} opened it again'})[k];globalThis.wdw=wdw;";
    const box = open<(rows: object[], says: string) => FakeElement>("(rows,says)=>{" + words + "const b=el('div','');TH_SAID={id:'AP-1',rows};stepMore(b,'signed',{id:'AP-1'},says,false);return b}");
    const row = (n: number, b: string) => ({ at: ts(n), b, s: "Nothing is paid.", bad: false }), when = open<string>(`stamp('${ts(5)}')`);
    const got = box([row(3, "Ann took the payment request back"), row(4, "Ann opened it again"), row(5, "Ann took the payment request back")], `Ann took the request back on ${when}.`).textContent;
    expect(got.match(/took the payment request back/g), "the older one stays").toHaveLength(1);
    expect(got).toMatch(/3 Dec.*Ann opened it again/);
  });
  it("on a phone the steps stand open only once it is paid; before that what a person can do comes first", async () => {
    const once = async (o: object) => (await page("en", { paid_at: null, ...o })).thread.dataset.once;
    expect(await once({ status: "paid", paid_at: ts(7) })).toBe("true");
    for (const o of [{ status: "ready", proposal_id: null }, { status: "ready", withdrawn: { as: "take_back", by: "Ann", at: ts(5) } }, { status: "waiting_cfo", proposal: { id: "P-1", status: "APPROVED" } }]) expect(await once(o), JSON.stringify(o)).toBe("false");
  });
  it("without an engine, the invoice as it came in stands beside what was read: no empty column, and no general note once it is paid", async () => {
    const { kids } = await page("en", {}, false), [docs, stack] = kids.find((k) => k.classList.contains("split"))!.children;
    expect(docs!.textContent).not.toContain("The invoice as received");
    expect(stack!.textContent).toContain("The invoice as received");
    expect(stack!.textContent).not.toContain("approved on the CFO's phone");
  });
  it("shows a paid invoice's steps once on a phone: no line to open them", async () => {
    const { thread } = await page();
    expect([thread.dataset.open, thread.dataset.once]).toEqual(["true", "true"]);
  });
  it("never says a file for the company's own bank is at the bank, paid or sent before the bank's statement does", async () => {
    const own = (state: string) => { const p = api.of(inv("waiting_cfo", { own_bank: { state, on: null, flag: null } }), null, { pr: { id: "P-1", status: "EXECUTED", kind: "bank_file_payment", signed_note: {}, terms_sha256: sha } }); return p.steps[3]; };
    expect(["filed", "pending", "booked", "returned", "check", "unpaid"].map(own)).toEqual(["next", "bank", "bank", "back", "unknown", "unknown"]);
    expect(own("confirmed"), "an owner's word, not the register's").toBe("bank");
  });
});
