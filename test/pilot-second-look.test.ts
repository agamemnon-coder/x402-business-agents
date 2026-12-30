// What a second pair of eyes found on a pilot's pages (29 Dec 2026), by the console's own script: the words for a device without
// Face ID, one menu label for every device, the page after a signature, a signature that was turned down, and what a practice
// payment leaves out. The pictures of the same are in test/browser/pilot-phone.check.ts.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { CO_WORDS } from "../cloud/src/consoleCompany.js";
import { MESSAGES } from "../src/ui/i18n.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer, type PageRun } from "./support/pageScript.js";
import { inScript } from "./support/inScript.js";

type J = Record<string, unknown>;
const ORIGIN = "https://app.example", ANDROID = "Mozilla/5.0 (Linux; Android 14) Chrome/140.0.0.0 Mobile Safari/537.36", M = MESSAGES as Record<"en" | "nl", Record<string, string>>;
const HTML = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], guest: false, tells: { email: false, push: false } });
const open = <F>(expose: string, lang: "en" | "nl", o: Partial<PageRun> = {}): F => runPage<F>(HTML, expose, { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) }, ...o });
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const ok = (json: unknown): PageAnswer => ({ status: 200, json });

describe.each(["en", "nl"] as const)("the words on a device that is not Apple's (%s)", (lang) => {
  const TABLES = ["WL_W", "WLP_W", "SI_W", "SG_W", "TD_W", "PP_W", "HU_W", "HO_W", "AWX_W", "BLC_W", "BO_W"];
  const w = open<{ m: J; tables: Record<string, Record<string, J>> }>(`({m:L.m,tables:{${TABLES.join()}}})`, lang, { userAgent: ANDROID });
  const said: string[] = [], walk = (o: object): void => { for (const v of Object.values(o)) if (typeof v === "string") said.push(...v.split(/(?<=[.!?:;]) /)); else if (v && typeof v === "object") walk(v as object); };
  walk(w.m); for (const t of TABLES) walk(w.tables[t]![lang]!);
  const own = lang === "nl" ? /vingerafdruk of pincode/i : /fingerprint or PIN/i;

  it("none still says Face ID, and none says finger or PIN twice", () => {
    expect(said.filter((s) => own.test(s)).length).toBeGreaterThan(50);
    expect(said.filter((s) => /Face ID/.test(s))).toEqual([]);
    expect(said.filter((s) => own.test(s) && /finger|\bPIN\b|passcode|Windows Hello|Touch ID|vinger|pincode|toegangscode/i.test(s.replace(own, "")))).toEqual([]);
  });
  it("the menu says the same on every device: that label is not one of them", () => {
    expect(w.m["cs.nav.pq"]).toBe(M[lang]["cs.nav.pq"]); expect(M[lang]["cs.nav.pq"]!.length).toBeLessThan(24);
  });
});

describe.each(["en", "nl"] as const)("a practice payment on its card (%s)", (lang) => {
  const P: J = { id: "P-1", kind: "supplier_payment", status: "PENDING_APPROVAL", terms_sha256: "a".repeat(64), challenge: "AAAA", warnings: [], practice_now: true, facts: [["Amount", "EUR 10.00"], ["Payee", "Own B.V."]], expires_at: "2027-01-01T00:00:00Z" };
  const ENG: J = { my_passkey: { credential_id: "AA", label: "iPhone" }, my_passkeys: [{ credential_id: "AA", label: "iPhone", kind: "classical" }], cancel_window: { minutes: 0 }, alert_channels: 0 };
  const bytes = new Uint8Array([1]).buffer, CREDENTIAL = { rawId: new Uint8Array([0]).buffer, response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes }, getClientExtensionResults: () => ({}) };
  const card = async (get: () => Promise<unknown>, over: J = {}, settled: J = {}) => {
    const c = open<{ box: FakeElement; tops: unknown[] }>(`(()=>{const tops=[];window.scrollTo=(x)=>{tops.push(x)};ME={kind:'session',scopes:['read','approve'],user:{},tenant:{}};return {tops,box:payCard({inv:{id:'AP-1',status:'waiting_cfo',currency:'EUR',proposal:${inScript({ ...P, ...over })}},eng:${inScript(ENG)},approve:true,write:false,moved:async()=>{tops.push('moved')}})}})()`, lang, {
      credentials: { get }, answer: (m, path) => path === "/v1/engine/proposals/P-1" ? ok({ proposal: { ...P, ...over } }) : path.endsWith("/terms") ? ok({ canonical: "{}", payee_on_file: null }) : path.endsWith("/wraps") ? ok({ company_id: null, legs: [] }) : m === "POST" && path.endsWith("/approve") ? ok({ status: "approved", message: "Approved.", terms_sha256: P.terms_sha256, settled }) : path === "/v1/engine" ? ok(ENG) : { status: 404, json: { error: "none" } },
    });
    await settle();
    const sign = () => c.box.descendants().find((e) => e.tagName === "button" && /\bsign\b/.test(String(e.className)))!;
    return { ...c, sign, press: async () => { await (sign().onclick as unknown as () => unknown)(); await settle(); } };
  };
  const cls = (n: FakeElement, x: string) => n.descendants().filter((e) => String(e.className).split(" ").includes(x)).map((e) => e.textContent);

  it("signed: the page goes to its top, where it says that it was paid; not for a file that is still to be taken, nor when the bank refused", async () => {
    const yes = async () => CREDENTIAL;
    const a = await card(yes); await a.press(); expect(cls(a.box, "note-ok").length, a.box.textContent).toBeGreaterThan(0); expect(JSON.parse(JSON.stringify(a.tops))).toEqual(["moved", { top: 0 }]);
    for (const s of [{ transfer_status: "FILED" }, { error: "the bank refused" }]) { const b = await card(yes, {}, s); await b.press(); expect(b.tops, JSON.stringify(s)).toEqual(["moved"]); }
  });
  it("turned down: one line that says nothing was paid, the help one tap away, and the button is still there", async () => {
    const c = await card(() => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }))); await c.press();
    expect(cls(c.box, "note-bad")).toEqual([M[lang]["cs.eng.not_signed"]]); expect(c.box.textContent).toContain(M[lang]["cs.eng.help"]); expect((c.sign() as unknown as { disabled?: boolean }).disabled).toBeFalsy(); expect(c.tops).toEqual([]);
  });
  it("where that line stands alone, it names the passcode and the second key itself", () => { expect(M[lang]["cs.eng.cancelled"]).toMatch(lang === "nl" ? /toegangscode.*tweede sleutel/ : /passcode.*second key/); });
  it("says nothing of a second key on a practice payment, and does on any other", () => {
    const f = open<(plain: boolean) => FakeElement>(`(plain)=>payKeys(${inScript(ENG)},null,plain)`, lang);
    expect(f(true).textContent).toBe(lang === "nl" ? "Je tekent met Face ID." : "You sign with Face ID."); expect(f(false).textContent).toMatch(/post-(quantum|kwantum)/);
  });
  it("no offer to pay a practice invoice or a practice copy from the company's own bank; another one has it", () => {
    const f = open<(i: object) => unknown>("(i)=>obOffer(i,()=>0,()=>0)", lang, { answer: () => ok({ account: {} }) });
    expect([{ practice: true }, { practice_copy: { of: "AP-1" } }].map((x) => f({ currency: "EUR", ...x }))).toEqual([null, null]); expect(f({ currency: "EUR" })).not.toBeNull();
  });
});

it("the link of an invite, tapped again by somebody who is logged in to that company: on to Home, and nothing is asked with its key", async () => {
  const asked: string[] = [], keys: string[] = [];
  const p = open<{ start(): void; at(): string }>("({at:()=>location.hash,start:()=>startView(new URLSearchParams('c=acme&k=pck_aaaaaaaaaaaaaaaa'))})", "en", { answer: (m, path, _b, h) => { asked.push(`${m} ${path}`); keys.push(h?.["authorization"] ?? ""); return ok({ items: [] }); } });
  p.start(); await settle();
  expect(p.at()).toBe("#/overview"); expect(keys.join()).not.toContain("pck_");
});

it("a page that opens goes to its top wherever the one before it stood; an address with a place in it keeps that place", () => {
  const f = open<(h: string) => unknown[]>("(h)=>{const t=[];let drawn;window.scrollTo=(...x)=>{t.push(x)};window.MutationObserver=class{constructor(f){drawn=f}observe(){}disconnect(){}};location.hash=h;view().replaceChildren(el('p','','the page before'));fastLeave(1);Object.defineProperty(view().children.at(-1),'isConnected',{value:false});drawn();return t}", "en");
  expect(JSON.parse(JSON.stringify(f("#/invoices")))).toEqual([[0, 0]]); expect(f("#/settings?at=people")).toHaveLength(0);
});

it("a company that is no sandbox never reads the founder's first name in Settings", () => { for (const w of [CO_WORDS.en, CO_WORDS.nl]) for (const [k, v] of Object.entries(w)) if (!k.startsWith("fbx_")) expect(String(v), k).not.toMatch(/\bMax\b/); });
