// The payment page of the portal and what goes with it (22 Dec 2026): which keys sign, said from the engine's own list; an
// invoice held as a possible copy, both side by side, with one passkey confirmation for one act; the admin's form for the
// business identity check; the freeze line. Refusals first: a payment held as a copy is not offered for signing, a
// statement the server changed is never signed, nothing is sent unticked, and nobody learns who froze the platform or why.
import { createHash, webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HOLD_WORDS, HOLDS_JS } from "../cloud/src/consoleHolds.js";
import { KYB_JS, KYB_WORDS } from "../cloud/src/consoleKyb.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { KybBody } from "../cloud/src/pilotKyb.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";
import { pdfOf } from "./fakes/pdf.js";
import { testKyb } from "./support/pilotKyb.js";
import { ORIGIN, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const sha = (...parts: (string | Uint8Array)[]) => { const h = createHash("sha256"); for (const p of parts) h.update(p); return h; };
const en = { L: { lang: "en", m: MESSAGES.en, data: {} }, Intl, Date, setTimeout, el: () => ({}), ic: () => ({}) };

describe("which keys sign, in the engine's own state", () => {
  const { payKeysOf, payState } = runInNewContext(
    `${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';${TODAY_JS};${PAYMENT_JS};({payKeysOf,payState})`,
    en) as { payKeysOf(e: object | null): { k: string; n?: number; m?: number; off?: boolean } | null; payState(i: object, p: object | null, twin?: boolean): string };
  const key = (kind: string, cooling_until: string | null = null) => ({ kind, cooling_until });
  const keys = (e: object | null) => { const r = payKeysOf(e); return r && { ...r }; };
  it("says nothing before there is an approval key, and never that the post-quantum key is on when it is not", () => {
    expect(keys(null)).toBeNull();
    expect(keys({ my_passkeys: [] })).toBeNull();
    expect(keys({ my_passkeys: [key("p256")] })).toEqual({ k: "one", off: true });
    expect(keys({ my_passkeys: [key("p256")], require_hybrid: { enforced: true } })).toEqual({ k: "need", off: true });
  });
  it("one of two devices with the key is not both, and a key still cooling off does not count beside one that signs", () => {
    expect(keys({ my_passkeys: [key("hybrid"), key("p256")] })).toEqual({ k: "some", n: 1, m: 2 });
    expect(keys({ my_passkeys: [key("p256"), key("hybrid", "2026-12-23T00:00:00Z")] })).toEqual({ k: "one", off: true });
    expect(keys({ my_passkeys: [key("hybrid")] })).toEqual({ k: "both" });
  });
  it("an invoice held as a possible copy never reads as one that only waits for a signature", () => {
    const i = { id: "AP-1", status: "waiting_cfo", currency: "EUR", total: "1.00", findings: [] };
    expect(payState(i, { status: "PENDING_APPROVAL" }, true)).toMatch(/^Held until you decide/);
    expect(payState(i, { status: "PENDING_APPROVAL" })).not.toMatch(/^Held/);
  });
});

describe("one passkey confirmation for one act (cloud/src/consoleHolds.ts)", () => {
  const TAG = "purser/hold-action/v1", NONCE = Buffer.alloc(32, 7).toString("base64url");
  // The same statement by node's own hashing, as docs/security/fraud-defense.md describes it.
  const statement = (s: { action: string; company: string; other: string | null; target: string }, bound: string) =>
    sha(TAG, Uint8Array.of(0), JSON.stringify({ action: s.action, company: s.company, other: s.other, target: s.target, text_sha256: sha(bound).digest("hex"), v: 1 })).digest("hex");
  type Sent = { path: string; body: Record<string, unknown> };
  const load = (serverSha: (body: Record<string, string>) => string) => {
    const signed: Uint8Array[] = [], sent: Sent[] = [];
    const page = runInNewContext(`${HOLDS_JS};({holdStatement,holdChallenge,holdConfirm})`, {
      NL: false, TextEncoder, Uint8Array, crypto: webcrypto, CFG: { rpId: "cloud.test" }, t: (k: string) => k, hasPasskeys: () => true, me: async () => ({ tenant: { id: "t_a" } }),
      fromB64u: (s: string) => new Uint8Array(Buffer.from(s, "base64url")), b64u: (u: Uint8Array) => Buffer.from(u).toString("base64url"), assertionOf: () => ({ signature: "s" }),
      navigator: { credentials: { get: async (o: { publicKey: { challenge: Uint8Array; userVerification: string } }) => { expect(o.publicKey.userVerification).toBe("required"); signed.push(o.publicKey.challenge); return { rawId: Uint8Array.of(1, 2) }; } } },
      api: async (path: string, o: { body: Record<string, string> }) => { sent.push({ path, body: { ...o.body } }); return { challenge_id: "h1", statement_sha256: serverSha(o.body), nonce: NONCE }; },
    }) as { holdStatement(s: object): Promise<string>; holdConfirm(a: string, target: string, other: string | null, text: string): Promise<object> };
    return { page, signed, sent };
  };
  it("the page works out the same statement as the documented one; an IBAN is bound without spaces, in capitals", async () => {
    const { page } = load(() => "");
    expect(await page.holdStatement({ action: "reject", company: "t_a", target: "AP-2", other: null, text: "  a copy " })).toBe(statement({ action: "reject", company: "t_a", other: null, target: "AP-2" }, "a copy"));
    expect(await page.holdStatement({ action: "ask_bank", company: "t_a", target: "ben_1", other: null, text: "nl02 abna 0123 4567 89" })).toBe(statement({ action: "ask_bank", company: "t_a", other: null, target: "ben_1" }, "NL02ABNA0123456789"));
  });
  it("a statement about another invoice, company, act or text is never signed", async () => {
    const right = { action: "release_copy", company: "t_a", other: "AP-2", target: "AP-1" };
    for (const bad of [statement({ ...right, target: "AP-9" }, "called both"), statement({ ...right, company: "t_b" }, "called both"), statement({ ...right, action: "reject" }, "called both"), statement(right, "something else"), ""]) {
      const { page, signed } = load(() => bad);
      await expect(page.holdConfirm("release_copy", "AP-1", "AP-2", "called both")).rejects.toThrow(HOLD_WORDS.en.e_statement);
      expect(signed).toEqual([]);
    }
  });
  it("the right one is signed once, in its own domain, and goes to no other route", async () => {
    const s = statement({ action: "release_copy", company: "t_a", other: "AP-2", target: "AP-1" }, "called both");
    const { page, signed, sent } = load(() => s);
    expect({ ...(await page.holdConfirm("release_copy", "AP-1", "AP-2", "called both")) }).toMatchObject({ challenge_id: "h1", credential_id: "AQI" });
    expect(signed.map((u) => Buffer.from(u).toString("hex"))).toEqual([sha(TAG, Uint8Array.of(1), Buffer.from(s, "hex"), Buffer.from(NONCE, "base64url")).digest("hex")]);
    expect(sent).toEqual([{ path: "/v1/engine/hold-actions/challenge", body: { action: "release_copy", target: "AP-1", other: "AP-2", text: "called both" } }]);
    // The five-minute step-up covers any act in its window: this card never asks for it.
    expect(HOLDS_JS).not.toMatch(/stepUp|step-up'|\/approve|\/pay'/);
  });
});

describe("the business identity check in the admin's form (cloud/src/consoleKyb.ts)", () => {
  const { kybBody, kybCommand } = runInNewContext(`${KYB_JS};({kybBody,kybCommand})`, { NL: false }) as { kybBody(f: object): { error?: string; field?: string; body?: unknown }; kybCommand(a: string, b: string): string };
  const good = testKyb("Acme BV", new Date("2026-12-22T00:00:00Z"));
  const typed = (o: object = {}) => ({ ...good, screening: `> purser sanctions:screen\n\n${JSON.stringify(good.screening, null, 2)}\n`, ...o });
  it("sends nothing unticked, unfinished, or with a listed name left unexplained", () => {
    expect(kybBody(typed({ confirmed: false }))).toMatchObject({ field: "confirmed", error: KYB_WORDS.en.e_confirm });
    for (const k of ["company_name", "registration_number", "country", "signatory_name", "signatory_email", "company_domain", "screening"]) expect(kybBody(typed({ [k]: " " })).field, k).toBe(k);
    expect(kybBody(typed({ screening: "clear" })).field).toBe("screening");
    expect(kybBody(typed({ screening: JSON.stringify({ ...good.screening, result: "potential" }) })).field).toBe("potential_hit_review");
  });
  it("what it sends is what the API reads", () => {
    const r = kybBody(typed({ country: "nl" }));
    expect(r.error).toBeUndefined();
    expect(KybBody.parse(JSON.parse(JSON.stringify(r.body)))).toMatchObject({ company_name: "Acme BV", country: "NL", confirmed: true, screening: { result: "clear" } });
  });
  it("the command it shows holds the two names as two words, whatever is in them", () => {
    expect(kybCommand("Acme BV", "O'Brien; rm -rf ~")).toBe("npm run sanctions:screen -- --company 'Acme BV' --signatory 'O'\\''Brien; rm -rf ~'");
    expect(kybCommand("A$(id)\n`id`", "B")).toBe("npm run sanctions:screen -- --company 'A$(id) `id`' --signatory 'B'");
  });
});

describe("what the pages read", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, s = "", genuine = "", copy = "";
  const bill = (vendor: string, no: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: 07-11-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: ${no}`;
  const upload = async (key: string, text: string) => ((await c.req("POST", "/v1/engine/documents", { key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as { id: string }).id;
  type Side = { id: string; iban_last4: string; payee: unknown };
  const same = async (key: string, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as { id: string; same_invoice?: { held: boolean; mine: Side; others: Side[] } }[]).find((i) => i.id === id)!.same_invoice;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    c = testCloud({ engine: true });
    vi.setSystemTime(c.clock.now);
    A = await c.tenant("northwind"); B = await c.tenant("bravo");
    for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
    s = await signIn(c, "northwind", A.ownerPasskey);
    // The other company has an invoice with this number and total too: it is never shown beside these.
    await upload(B.session, bill("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00"));
    genuine = await upload(s, bill("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00"));
    copy = await upload(s, bill("Kustwerk Logistiek B.V.", "ZV-4471", "NL02 ABNA 0123 4567 89"));
  }, 60_000);
  afterAll(() => { c.close(); vi.useRealTimers(); });

  it("both invoices, from either one, and only this company's own", async () => {
    const g = (await same(s, genuine))!, k = (await same(s, copy))!;
    expect(g.mine).toMatchObject({ id: genuine, iban_last4: "4300", payee: null });
    expect(g.others.map((x) => x.id)).toEqual([copy]);
    expect(k.others.map((x) => x.id)).toEqual([genuine]);
    const theirs = ((await c.req("GET", "/v1/engine/invoices", { key: B.session })).json.items as { id: string; same_invoice?: unknown }[]);
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.same_invoice).toBeUndefined();
  });
  it("only the end of an account number, never the whole of it", async () => {
    expect(JSON.stringify(await same(s, genuine))).not.toMatch(/NL\d\d ?[A-Z]{4}|0417 ?1643|0123 ?4567/);
  });
  it("the freeze is told with its time alone: not who set it, not why", async () => {
    expect((await c.req("GET", "/v1/me", { key: s })).json.frozen).toBeNull();
    const now = new Date(c.clock.now);
    await setFreeze(c.env.sql, { on: true, by: "ops-2026q4", reason: "a leaked signing key", now });
    const r = (await c.req("GET", "/v1/me", { key: s })).json as { frozen: unknown };
    expect(r.frozen).toEqual({ since: now.toISOString() });
    expect(JSON.stringify(r)).not.toMatch(/ops-2026q4|leaked/);
    await setFreeze(c.env.sql, { on: false, by: "ops-2026q4", reason: "over", now });
    expect((await c.req("GET", "/v1/me", { key: s })).json.frozen).toBeNull();
  });
  it("the console's page takes no script or style from elsewhere and carries none of the deployment's secrets", async () => {
    const html = await (await c.fetch(`${ORIGIN}/`)).text();
    expect(html).not.toMatch(/<script[^>]*\ssrc=|<link[^>]*rel="?stylesheet|@import|url\(["']?(https?:)?\/\//i);
    const secrets = Object.entries(c.env as unknown as Record<string, unknown>).filter(([k, v]) => typeof v === "string" && v.length >= 12 && !["origin", "rpId", "mailDomain"].includes(k)) as [string, string][];
    expect(secrets.length).toBeGreaterThan(0);
    for (const [k, v] of secrets) expect(html.includes(v), k).toBe(false);
  });
});
