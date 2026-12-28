// The console's approval-log page (#/approval-log; cloud/src/approvalLogView.ts): the person reads what was signed with their own
// key, with whom it pays and how much, and what to do about one they did not sign; in red an approval recorded as signed
// that is not, one the log lacks, a log that does not add up, and a log this device saw otherwise before, each in words an
// owner reads and never in the check's own. With the log off nothing leads to the page, and the page says only that.
import { describe, expect, it } from "vitest";
import { APPROVAL_LOG_VIEW_JS } from "../cloud/src/approvalLogView.js";
import { consolePage } from "../cloud/src/console.js";
import { REGISTER_JS } from "../cloud/src/consoleRegister.js";
import { SETTINGS_JS } from "../cloud/src/consoleSettings.js";
import { KEYLOG_VIEW_JS } from "../cloud/src/keyLogView.js";
import { MESSAGES } from "../src/ui/i18n.js";

class Node { kids: (Node | string)[] = []; constructor(readonly tag: string, public cls: string) {} }
const el = (tag: string, cls: string, kids?: unknown): Node => { const n = new Node(tag, cls); n.kids = ([] as (Node | string)[]).concat((kids ?? []) as Node[]); return n; };
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const view = new Function(`${KEYLOG_VIEW_JS}${APPROVAL_LOG_VIEW_JS}\nreturn approvalLogViewOf;`)() as
  (m: unknown, log: unknown, check: unknown, t: unknown, e: typeof el, f: unknown) => Node[] | null;
const tr = (lang: "en" | "nl") => (k: string, v: Record<string, unknown> = {}) => ((MESSAGES[lang] as Record<string, string>)[k] ?? `MISSING:${k}`).replace(/\{(\w+)\}/g, (_, x: string) => String(v[x] ?? `{${x}}`));
const fmt = { stamp: (iso: string) => `at ${iso}`, amount: (c: string, a: string) => `${c} ${a}` };
const CFO = { kind: "session", demo: null };
const line = (i: number, decision: string, o: Record<string, unknown> = {}) => ({ entry: { i, decision, at: `2026-12-2${i}` }, subject: `P-000${i}`, payment: { payee: `Supplier ${i}`, amount: "10.00", currency: "EUR" }, mine: true, signature: "verified", ...o });
const LOG = { on: true, state: "ok", reason: null, head: { size: 5, root: "cd".repeat(32) }, not_logged: [],
  entries: [line(0, "approved"), line(1, "refused"), line(2, "within_limit", { mine: false, signature: "code" }), line(3, "approved", { mine: false }), line(4, "first_of_two_people", { payment: null })] };

describe("the approval log's card", () => {
  for (const lang of ["en", "nl"] as const) it(`lists my own decisions, newest first, and says what to do about one I did not sign (${lang})`, () => {
    const kids = view(CFO, LOG, { ok: true, fresh: 0 }, tr(lang), el, fmt)!, all = kids.map(text).join("\n"), M = MESSAGES[lang] as Record<string, string>;
    expect(all).not.toContain("MISSING:");
    expect(kids.some((k) => k.cls === "note-bad")).toBe(false);
    expect(kids.find((k) => k.tag === "ul")!.kids.map(text)).toEqual([
      `${M["cs.al.d.first_of_two_people"]}: P-0004 · at 2026-12-24`, `${M["cs.al.d.refused"]}: Supplier 1, EUR 10.00 · at 2026-12-21`, `${M["cs.al.d.approved"]}: Supplier 0, EUR 10.00 · at 2026-12-20`]);
    expect(all).toContain(M["cs.al.ask"]);
  });

  it("shows in red what is wrong: whoever's name it is in, and without saying that payments stopped", () => {
    const red = (log: object, check: object = { ok: true, fresh: 0 }) => view(CFO, { ...LOG, ...log }, check, tr("en"), el, fmt)!.filter((k) => k.cls === "note-bad").map(text);
    expect(red({ entries: [...LOG.entries, line(5, "approved", { mine: false, signature: "unsigned" })] })).toEqual([expect.stringContaining("the signature is not right: Supplier 5, EUR 10.00.")]);
    expect(red({ not_logged: ["P-0009"] })).toEqual(["Signed, but missing from this log: P-0009. Tell Purser."]);
    expect(red({}, { ok: false, kind: "fork" })).toEqual([expect.stringMatching(/^This device saw another version of this log\. Tell Purser/)]);
    expect(red({}, { ok: false, kind: "rollback" })).toEqual([expect.stringMatching(/^This device saw a longer version of this log\. Tell Purser/)]);
    const broken = view(CFO, { ...LOG, state: "fork", reason: "rewritten", entries: [] }, null, tr("en"), el, fmt)!;
    expect(broken.map(text).at(-1)).toContain("Payments go on.");
    expect(broken.some((k) => k.tag === "ul")).toBe(false);
  });

  it("says what is wrong with a log in the reader's own language, never in the check's words", () => {
    const kinds = ["fork", "rollback", "bad_head", "tampered", "left_out", "one_nobody_knows_yet"];
    for (const lang of ["en", "nl"] as const) {
      const said = kinds.map((state) => view(CFO, { ...LOG, state, reason: "its entries no longer hash to the root its signed head names", entries: [] }, null, tr(lang), el, fmt)!.map(text).join(" "));
      expect(new Set(said).size, lang).toBe(kinds.length);
      for (const s of said) { expect(s).not.toMatch(/MISSING|undefined|[{}]|hash|root|head/); expect(s).toContain(lang === "nl" ? "Betalingen gaan door." : "Payments go on."); }
    }
  });

  it("is not there for a key, the demo company, or with the log off; the page carries it once", () => {
    expect(view({ kind: "key" }, LOG, null, tr("en"), el, fmt)).toBeNull();
    expect(view(CFO, { ...LOG, on: false }, null, tr("en"), el, fmt)).toBeNull();
    expect(consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "in.example", engine: true }).split("function approvalLogViewOf(").length - 1).toBe(1);
  });
});

describe("the way to the page", () => {
  /** The page and what leads to it, run with the two logs as `on` says. */
  const run = (on: { approvals: boolean; keys: boolean }, m: object = CFO) => {
    const asked: string[] = [], drawn: Node[] = [];
    const api = async (path: string) => { asked.push(path); if (path.startsWith("/v1/approvals")) return { items: [{ outcome: "approved", outcome_words: "Approved", who: "Carla", seq: 1, at: "2026-12-20", currency: "EUR", amount_cents: 100 }], more: false };
      return path.startsWith("/v1/engine/approval-log") ? { ...LOG, on: on.approvals, log_id: "a" } : { on: on.keys, state: "ok", log_id: "k", head: LOG.head, keys: [] }; };
    class El extends Node { replaceChildren(...k: Node[]) { this.kids = k.filter(Boolean); } append(...k: Node[]) { this.kids.push(...k); } setAttribute() { /* not looked at */ } }
    const make = (tag: string, cls: string, kids?: unknown) => { const n = new El(tag, cls); n.kids = ([] as (Node | string)[]).concat((kids ?? []) as Node[]).filter((k) => k !== null && k !== undefined); return n; };
    const M = { me: async () => m, CFG: { engine: true }, S: { token: "s" }, NL: false, api, t: tr("en"), el: make, running: () => () => true, title: () => undefined, riseIn: () => undefined, stamp: fmt.stamp, ma: fmt.amount, localStorage: { getItem: () => null, setItem: () => undefined },
      view: () => ({ replaceChildren: (...k: Node[]) => { drawn.splice(0, drawn.length, ...k); } }), head: (h: string, sub?: string) => make("div", "head", [make("h1", "", h), sub ? make("p", "lede", sub) : null]), btn: (l: string) => make("button", "", l), note: (x: string) => make("p", "", x),
      vxw: (w: { en: Record<string, string> }, k: string) => w.en[k] ?? k, vxLink: () => null, whoSaid: (x: string) => x, vxMoney: () => "EUR 1.00", vxSeg: () => null, sealMini: () => null, ic: () => null, still: () => null, saveFile: () => undefined, Expired: class extends Error {}, document: {}, securityShown: () => false, gvMay: () => false, offboardingShown: () => false };
    const js = new Function(...Object.keys(M), `${KEYLOG_VIEW_JS}${APPROVAL_LOG_VIEW_JS}${SETTINGS_JS}${REGISTER_JS}\nreturn { logsView, registerView, logsOn };`)(...Object.values(M)) as Record<"logsView" | "registerView" | "logsOn", (m?: unknown) => Promise<unknown>>;
    const links = (n: Node | string): string[] => (typeof n === "string" ? [] : [(n as unknown as { href?: string }).href ?? "", ...n.kids.flatMap(links)].filter(Boolean));
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { asked, page: async () => { await js.logsView(); return drawn.map(text).join("\n"); }, register: async () => { await js.registerView(); await settle(); return drawn.flatMap(links); }, on: () => js.logsOn(m) };
  };
  const M = MESSAGES.en as Record<string, string>;

  it("with both logs off the page says only that, and no more that every payment is in it", async () => {
    const said = await run({ approvals: false, keys: false }).page();
    expect(said).toContain(M["cs.al.off"]);
    expect(said).not.toContain(M["cs.al.lede"]);
    // One of them on: its card, and still no word that every payment is in a log that is off.
    const keys = await run({ approvals: false, keys: true }).page();
    expect(keys).toContain(M["cs.kt.can_h"]);
    expect(keys).not.toContain(M["cs.al.lede"]);
    expect(await run({ approvals: true, keys: true }).page()).toContain(M["cs.al.lede"]);
  });

  it("Approvals and Settings lead to it only when one of the logs is on, for a person of a company of their own", async () => {
    expect(await run({ approvals: false, keys: false }).register()).toEqual([]);
    expect(await run({ approvals: true, keys: true }).register()).toEqual(["#/approval-log"]);
    for (const [on, is] of [[{ approvals: false, keys: false }, false], [{ approvals: true, keys: false }, true], [{ approvals: false, keys: true }, true]] as const) expect(await run(on).on()).toBe(is);
    for (const m of [{ kind: "session", demo: { as_of: "2026-10-31" } }, { kind: "key", demo: null }]) { const guest = run({ approvals: true, keys: true }, m); expect(await guest.on()).toBe(false); expect(guest.asked).toEqual([]); expect(await guest.register()).toEqual([]); }
    const page = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "in.example", engine: true });
    expect(page).toContain("kt:ask(true,()=>logsOn(m))");
    expect(page).toContain("const kt=(await asked.kt.catch((e)=>{if(e instanceof Expired)throw e;return false}))?");
  });
});
