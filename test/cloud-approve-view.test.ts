// The CFO's dedicated approval screen in Purser Cloud (cloud/src/approveView.ts; P06-025, X-591-100, X-591-102, P06-046).
// The page's own reading of the terms (APPROVE_TERMS_JS, the text the page carries) runs here against the real cloud and
// engine (test money, the stand-in bank, a software passkey): what the screen shows is exactly the terms whose SHA-256 is
// signed, field for field, with nothing added; the amount and the payee it puts first are read from those fields; the
// challenge it derives itself is the one the engine verifies. And what it refuses: terms that do not hash to the
// proposal's hash, are not canonical, are of another proposal or whose challenge is not theirs; an amount not in its
// plain decimal form (thousands separators, a decimal comma, another script's digits, a no-break space); a payee whose
// name hides or reorders text. Another company reads none of the terms.
import { REPORT_TO } from "../cloud/src/baseHeaders.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { APPROVE_OPEN_JS, APPROVE_TERMS_JS, approveViewCsp, approveViewId, approveViewPage } from "../cloud/src/approveView.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { canonicalTerms } from "../src/try/receipt.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { mixedScriptWord } from "../src/policy/scripts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Row { path: string; value: string; raw: unknown; flags?: string[] }
interface Amount { currency: string | null; value: unknown; path: string; display: string | null; spoken: string | null }
interface Shown { path: string; role: "amount" | "currency" | "payee" | "account"; text: string | null }
interface Model { kind: string; amounts: Amount[]; payee: { path: string; text: string; visible: string; flags: string[] } | null; account: { path: string; text: string; tail: number; last4_only: boolean } | null; shown: Shown[]; rows: Row[]; blocked: string[]; warnings: string[]; odd: string[]; test_money: boolean }
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
interface TermsView { proposal_id: string; status: string; terms_sha256: string; canonical: string; expires_at: string | null }
/** One of each kind of character that draws nothing: spaces of no width, directions, fillers, marks, tags, selectors. */
const UNSEEN = [..."\u00AD\u034F\u061C\u115F\u17B4\u180B\u200B\u200E\u202E\u2060\u2065\u2066\u206A\u206F\u2800\u3164\uFE0F\uFEFF\uFFA0\uFFF9\uFFFB\u{1BCA0}\u{1D159}\u{1D173}\u{13430}\u{16FE4}\u{E0041}\u{E0100}\u{E01EF}\uE000\uFFFE\uD83D"];
const H = new Function(`${APPROVE_TERMS_JS}${APPROVE_OPEN_JS}\nreturn { avOpen, avCheck, avModel, avRows, avFlags, avVisible, avAmount, avChallenge, avNotYou };`)() as {
  avNotYou: (me: unknown) => [string, Record<string, string>?];
  avCheck: (v: unknown, p: unknown) => Promise<{ ok: true; terms: Record<string, unknown>; hash: string; challenge: string } | { ok: false; why: string }>;
  avModel: (t: Record<string, unknown>, lang: "en" | "nl") => Model;
  avOpen: (t: Record<string, unknown>, m: Model, lang: "en" | "nl") => Open;
  avRows: (t: unknown) => Row[];
  avFlags: (s: string) => string[];
  avVisible: (s: string) => string;
  avAmount: (c: string, v: string, lang: "en" | "nl") => string | null;
  avChallenge: (hash: string) => Promise<string>;
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The leaves of the terms, walked here on their own (not by the page's code): [path, value] in canonical order. */
function leaves(v: unknown, path = ""): [string, unknown][] {
  if (v !== null && typeof v === "object") {
    const keys = Array.isArray(v) ? v.map((_, i) => i) : Object.keys(v).sort();
    if (!keys.length) return [[path, v]];
    return keys.flatMap((k) => leaves((v as Record<string | number, unknown>)[k], Array.isArray(v) ? `${path}[${k}]` : `${path ? `${path}.` : ""}${k}`));
  }
  return [[path, v]];
}
/** The terms built back from what the screen lists: if they canonicalise to the signed text, the list is the terms. */
function rebuilt(rows: Row[]): unknown {
  const root: Record<string, unknown> = {};
  for (const r of rows) {
    const parts = r.path.match(/[^.[\]]+/g)!;
    let at: Record<string, unknown> | unknown[] = root;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const key: string | number = Array.isArray(at) ? Number(p) : p;
      if (last) { (at as Record<string | number, unknown>)[key] = r.raw; return; }
      const nextIsIndex = /^\d+$/.test(parts[i + 1]!);
      (at as Record<string | number, unknown>)[key] ??= nextIsIndex ? [] : {};
      at = (at as Record<string | number, unknown>)[key] as Record<string, unknown>;
    });
  }
  return root;
}

it("who may not approve reads why: after the last CFO was removed until when nobody does, not that only the CFO does", () => {
  expect(H.avNotYou({ scopes: ["read"] })).toEqual(["av.cfo_only"]);
  for (const me of [{ approves_from: "2026-11-11T12:00:00.000Z" }, { cfo_wait: { until: "2026-11-11T12:00:00.000Z" } }]) expect(H.avNotYou(me)).toEqual(["cs.eng.owner_waits", { at: "2026-11-11 12:00" }]);
  // The page carries those words in both languages.
  const page = approveViewPage("n", { origin: ORIGIN, rpId: RP });
  for (const l of ["en", "nl"] as const) expect(page).toContain(MESSAGES[l]["cs.eng.owner_waits"]);
});

let c: TestCloud, A: TestTenant, B: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
async function invoiceToPay(t: TestTenant): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: t.session });
  const p = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: t.session });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  return p.json.proposal as Proposal;
}
const read = async (id: string, key = A.session) => {
  const p = await c.req("GET", `/v1/engine/proposals/${id}`, { key });
  const v = await c.req("GET", `/v1/engine/proposals/${id}/terms`, { key });
  return { p: p.json.proposal as Proposal, v: v.json as unknown as TermsView, status: v.status };
};

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  B = await c.tenant("othercorp");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterAll(() => c.close());

describe("the approval screen shows exactly the signed terms (X-591-100)", () => {
  it("every field it lists is a field of the terms whose SHA-256 is signed, and nothing else; the amount and payee come first, from those fields; the engine verifies the challenge the page derived", async () => {
    const pr = await invoiceToPay(A);
    const { p, v } = await read(pr.id);
    const check = await H.avCheck(v, p);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    // The terms the page hashed are the canonical text the engine signs, and their hash is the proposal's.
    expect(sha(v.canonical)).toBe(p.terms_sha256);
    expect(canonicalTerms(check.terms)).toBe(v.canonical);
    expect(check.challenge).toBe(challengeFor(p.terms_sha256));
    for (const lang of ["en", "nl"] as const) {
      const m = H.avModel(check.terms, lang);
      // Field for field: the rows are the terms' leaves in canonical order, and they rebuild exactly the signed text.
      expect(m.rows.map((r) => [r.path, r.raw])).toEqual(leaves(JSON.parse(v.canonical)));
      expect(canonicalTerms(rebuilt(m.rows))).toBe(v.canonical);
      expect(sha(canonicalTerms(rebuilt(m.rows)))).toBe(p.terms_sha256);
      // What comes first is read from the signed fields, each by its path: the amount and currency, then the payee.
      const t = check.terms as { amount: string; currency: string; beneficiary_name: string };
      expect(m.amounts).toHaveLength(1);
      expect(m.amounts[0]).toMatchObject({ path: "amount", value: t.amount, currency: t.currency });
      expect(m.rows.find((r) => r.path === m.amounts[0]!.path)!.raw).toBe(t.amount);
      expect(m.payee).toMatchObject({ path: "beneficiary_name", text: t.beneficiary_name });
      expect(m.rows.find((r) => r.path === m.payee!.path)!.raw).toBe(t.beneficiary_name);
      expect(m.blocked).toEqual([]);
      expect(m.amounts[0]!.display).toBe(H.avAmount(t.currency, t.amount, lang));
    }
    // The page signs the challenge it derived itself; the engine verifies it over these exact terms and pays.
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: check.hash, credential: phone.sign({ challenge: check.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.status).toBe("approved");
  });

  it("refuses terms that do not hash to the proposal's hash: one cent changed", async () => {
    const pr = await invoiceToPay(A);
    const { p, v } = await read(pr.id);
    const t = JSON.parse(v.canonical) as { amount: string };
    const cents = Number(t.amount.replace(".", "")) + 1;
    const changed = canonicalTerms({ ...t, amount: `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}` });
    expect(await H.avCheck({ ...v, canonical: changed }, p)).toEqual({ ok: false, why: "hash" });
    // Nor does a hash the server sent along with the changed terms help: it must be the proposal's own.
    expect(await H.avCheck({ ...v, canonical: changed, terms_sha256: sha(changed) }, p)).toEqual({ ok: false, why: "hash" });
  });

  it("refuses terms that are not canonical (so their hash cannot be checked), are of another proposal, or whose challenge is not theirs", async () => {
    const pr = await invoiceToPay(A);
    const { p, v } = await read(pr.id);
    expect(await H.avCheck({ ...v, canonical: ` ${v.canonical}` }, p)).toEqual({ ok: false, why: "form" });
    expect(await H.avCheck({ ...v, canonical: JSON.stringify(JSON.parse(v.canonical), null, 1) }, p)).toEqual({ ok: false, why: "form" });
    expect(await H.avCheck({ ...v, proposal_id: "P-9999" }, p)).toEqual({ ok: false, why: "proposal" });
    // A challenge of other terms (what a modified server would hand the passkey) is refused, even with the right hash.
    expect(await H.avCheck(v, { ...p, challenge: challengeFor(sha("other terms")) })).toEqual({ ok: false, why: "challenge" });
    // The raw hash as the challenge (scheme v0) is not this page's challenge either.
    expect(await H.avCheck(v, { ...p, challenge: Buffer.from(p.terms_sha256, "hex").toString("base64url") })).toEqual({ ok: false, why: "challenge" });
  });
});

/** The signed field at a path of the screen's ("amount", "totals.EUR", "lines[0].amount"). */
function fieldAt(t: unknown, path: string): unknown {
  return (path.match(/[^.[\]]+/g) ?? []).reduce<unknown>((v, k) => (v !== null && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), t);
}
/**
 * Whether what the top of the screen shows is the signed field it names, read here on its own (not by the page's code):
 * the amount is the signed decimal in the language's grouping, the currency its code, the payee its name, the account
 * its own first four (an IBAN's country and check digits) and last four characters with nothing but dots between.
 * Null when it is; else what differs.
 */
function showsSigned(t: Record<string, unknown>, s: Shown, lang: "en" | "nl", currency: unknown): string | null {
  const f = fieldAt(t, s.path);
  if (s.role === "currency") {
    const same = s.path === "currency" ? s.text === f : f !== null && typeof f === "object" && Object.keys(f).includes(String(s.text));
    return same && /^[A-Z]{3}$/.test(String(s.text)) ? null : `currency ${s.text} is not ${String(f)}`;
  }
  if (s.role === "amount") {
    const m = /^([A-Z]{3}) (.+)$/.exec(s.text ?? "");
    const [group, dec] = lang === "nl" ? [".", ","] : [",", "."];
    const plain = m ? m[2]!.split(group).join("").replace(dec, ".") : null;
    return m && m[1] === currency && plain === f ? null : `amount ${s.text} is not ${String(currency)} ${String(f)}`;
  }
  if (s.role === "payee") return s.text === f ? null : `payee ${s.text} is not ${String(f)}`;
  const raw = String(f).replace(/ /g, "");
  // Only the last four signed (iban_last4): exactly those, after the dots. Else the whole account, in groups of four.
  if (s.path === "iban_last4") return s.text === `•••• ${raw}` ? null : `account ${s.text} is not the signed last four ${raw}`;
  const groups = (s.text ?? "").split(" ");
  return groups.join("") === raw && groups.every((g, i) => g.length === 4 || (i === groups.length - 1 && g.length > 0)) ? null : `account ${s.text} is not ${String(f)} in groups of four`;
}

describe("the top of the screen: amount and currency, then payee and the whole signed account, each the signed field it names (X-591-100)", () => {
  it("every field shown first equals the field of the terms whose SHA-256 is signed, in that order, in English and Dutch", async () => {
    const pr = await invoiceToPay(A);
    const { p, v } = await read(pr.id);
    const check = await H.avCheck(v, p);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(sha(canonicalTerms(check.terms))).toBe(p.terms_sha256);
    const full: Record<string, unknown> = { ...JSON.parse(v.canonical) as Record<string, unknown>, account: "DE89 3704 0044 0532 0130 00" };
    for (const terms of [check.terms, full]) for (const lang of ["en", "nl"] as const) {
      const m = H.avModel(terms, lang);
      expect(m.shown.map((s) => s.role)).toEqual(["amount", "currency", "payee", "account"]);
      for (const s of m.shown) expect(showsSigned(terms, s, lang, terms.currency), `${lang} ${s.path}`).toBeNull();
      // Every one names a signed field: nothing at the top is of anything but the terms.
      for (const s of m.shown) expect(m.rows.some((r) => r.path === s.path || r.path.startsWith(`${s.path}.`)), s.path).toBe(true);
    }
    expect(H.avModel(check.terms, "en").shown.find((s) => s.role === "account")!.text).toBe(`•••• ${(check.terms as { iban_last4: string }).iban_last4}`);
    expect(H.avModel(full, "nl").shown.find((s) => s.role === "account")!.text).toBe("DE89 3704 0044 0532 0130 00");
    // The last four characters are where the screen's bold begins.
    const acct = H.avModel(full, "en").account!;
    expect(acct.text.slice(acct.tail).replace(/ /g, "")).toBe("3000");
  });

  it("two accounts that differ only in the middle look different at the top; a non-IBAN account is shown whole", () => {
    const top = (account: string) => H.avModel({ kind: "supplier_payment", amount: "100.00", currency: "EUR", beneficiary_name: "Acme", account }, "en").shown.find((s) => s.role === "account")!.text;
    const a = top("DE89370400440532013000"), b = top("DE89370400990532013000");
    expect(a).not.toBe(b);
    expect([a, b]).toEqual(["DE89 3704 0044 0532 0130 00", "DE89 3704 0099 0532 0130 00"]);
    expect(top("021000021-123456789")).toBe("0210 0002 1-12 3456 789");
    expect(top("123456789")).toBe("1234 5678 9");
  });

  it("the check above refuses a top that is not the signed field: a cent, another currency, another grouping, another payee, another account", () => {
    const t = { kind: "supplier_payment", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", account: "DE89370400440532013000" };
    expect(showsSigned(t, { path: "amount", role: "amount", text: "EUR 1,850.00" }, "en", "EUR")).toBeNull();
    expect(showsSigned(t, { path: "amount", role: "amount", text: "EUR 1,850.01" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "amount", role: "amount", text: "USD 1,850.00" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "amount", role: "amount", text: "EUR 1,850.00" }, "nl", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "beneficiary_name", role: "payee", text: "Bergtex Textil" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "account", role: "account", text: "DE89 3704 0044 0532 0130 00" }, "en", "EUR")).toBeNull();
    expect(showsSigned(t, { path: "account", role: "account", text: "DE89 •••• 3000" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "account", role: "account", text: "DE89 3704 0099 0532 0130 00" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned(t, { path: "account", role: "account", text: "DE8937040044 0532 0130 00" }, "en", "EUR")).not.toBeNull();
    expect(showsSigned({ iban_last4: "3000" }, { path: "iban_last4", role: "account", text: "•••• 3001" }, "en", "EUR")).not.toBeNull();
  });

  it("an account with anything hidden or oddly spaced is not grouped: shown whole, each such character as ⟨U+…⟩", () => {
    const m = H.avModel({ kind: "supplier_payment", amount: "100.00", currency: "EUR", beneficiary_name: "Acme", account: "DE89\u200B370400440532013000" }, "en");
    expect(m.account).toEqual({ path: "account", text: "DE89⟨U+200B⟩370400440532013000", tail: 30, last4_only: false });
    expect(H.avModel({ kind: "supplier_payment", amount: "100.00", currency: "EUR", beneficiary_name: "Acme", account: "DE89\u00A0370400440532013000" }, "en").account!.text).toBe("DE89⟨U+00A0⟩370400440532013000");
  });
});

describe("canonical amounts in English and Dutch, and what is not one (P06-046)", () => {
  it("shows the signed decimal in each language's grouping (its words for a screen reader: test/everyone-say.test.ts)", () => {
    expect(H.avAmount("EUR", "1234567.89", "en")).toBe("EUR 1,234,567.89");
    expect(H.avAmount("EUR", "1234567.89", "nl")).toBe("EUR 1.234.567,89");
    expect(H.avAmount("USD", "0.05", "nl")).toBe("USD 0,05");
    expect(H.avAmount("EUR", "999.00", "en")).toBe("EUR 999.00");
  });

  const terms = (amount: string, currency = "EUR") => ({ kind: "supplier_payment", amount, currency, beneficiary_name: "Bergtex GmbH", account: "DE89 3704 0044 0532 0130 00" });
  for (const [what, amount] of [
    ["English thousands separators", "1,234.56"], ["a Dutch decimal comma", "1.234,56"], ["a decimal comma", "12,50"], ["one decimal", "12.5"], ["no decimals", "1234"],
    ["full-width digits", "１２３.００"], ["Arabic-Indic digits", "١٢٣.٤٥"], ["Devanagari digits", "१२.००"],
    ["a no-break space", "1 234.56"], ["a narrow no-break space", "1 234.56"], ["a leading zero", "01234.56"], ["a sign", "-12.00"], ["an exponent", "1e3.00"],
  ] as const) {
    it(`refuses an amount with ${what} (${JSON.stringify(amount)}): not offered for signature`, () => {
      for (const lang of ["en", "nl"] as const) {
        const m = H.avModel(terms(amount), lang);
        expect(m.blocked).toContain("amount_form");
        expect(m.amounts[0]!.display).toBeNull();
      }
    });
  }
  it("refuses a currency that is not three capital letters", () => {
    for (const cur of ["eur", "EURO", "ЕUR", "E\u200BUR"]) expect(H.avModel(terms("12.00", cur), "en").blocked).toContain("currency_form");
  });
});

describe("Unicode that could mislead in a payee's name (P06-046)", () => {
  const model = (payee: string) => H.avModel({ kind: "supplier_payment", amount: "100.00", currency: "EUR", beneficiary_name: payee, account: "NL91ABNA0417164300" }, "en");
  it("refuses a name that reorders text (a bidi override): shown as ⟨U+202E⟩, never applied", () => {
    const m = model("Acme \u202Etset\u202C Ltd");
    expect(m.blocked).toContain("payee_hidden");
    expect(m.payee!.visible).toBe("Acme ⟨U+202E⟩tset⟨U+202C⟩ Ltd");
    for (const ch of ["\u2066", "\u2067", "\u2068", "\u2069", "\u200E", "\u200F", "\u061C", "\u202A", "\u202B", "\u202D"]) expect(model(`Acme${ch}Ltd`).blocked).toContain("payee_hidden");
  });
  it("refuses a name with hidden characters (zero width, soft hyphen, BOM, a control), shown as ⟨U+…⟩", () => {
    for (const ch of ["\u200B", "\u200C", "\u200D", "\u2060", "\u00AD", "\uFEFF", "\u0007", "\n"]) {
      const m = model(`Acme${ch}Ltd`);
      expect(m.blocked, JSON.stringify(ch)).toContain("payee_hidden");
      expect(m.payee!.visible).toMatch(/^Acme⟨U\+[0-9A-F]{4}⟩Ltd$/);
    }
  });
  it("refuses every character that draws nothing, one name at a time, and a name without a letter or a digit", () => {
    // A Japanese name that chooses the form of its own character is shown so, with a warning, and can be signed.
    expect(H.avFlags("\u6E21\u908A\u{E0100}")).toEqual(["form"]);
    expect(H.avVisible("\u908A\u{E0100}")).toBe("\u908A\u27E8U+E0100\u27E9");
    expect((H.avModel({ amount: "10.00", currency: "EUR", beneficiary_name: "Zeta GmbH", invoice_no: "\u908A\u{E0100}1" }, "en") as { odd: string[] }).odd).toEqual(["invoice_no"]);
    for (const odd of ["\u6E21\u908A\u{E0100}\u{E0101}", "Zee\u{E0100}land", "\u908A\uFE00"]) expect(H.avFlags(odd)).toContain("hidden");
    for (const ch of UNSEEN) {
      const m = H.avModel({ kind: "supplier_payment", amount: "10.00", currency: "EUR", beneficiary_name: `Ze${ch}ta GmbH` }, "en") as { payee: { visible: string }; blocked: string[] };
      const code = ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
      expect(m.blocked, code).toContain("payee_hidden");
      expect(m.payee.visible, code).toBe(`Ze\u27E8U+${code}\u27E9ta GmbH`);
    }
    for (const name of ["\u2800\u2800", " ", "\u3164", "...", "---"]) expect((H.avModel({ amount: "10.00", currency: "EUR", beneficiary_name: name }, "en") as { blocked: string[] }).blocked, JSON.stringify(name)).toContain("payee_hidden");
    for (const name of ["Zeta GmbH", "株式会社丸太運輸", "ООО Ромашка", "3M", "Müller & Söhne"]) expect((H.avModel({ amount: "10.00", currency: "EUR", beneficiary_name: name }, "en") as { blocked: string[] }).blocked, name).toEqual([]);
  });

  it("warns, shown as it is, about a no-break space, a word that mixes alphabets, look-alike letters, full-width letters and another script's digits", () => {
    expect(model("Acme Ltd").warnings).toContain("space");
    expect(model("Acme Ltd").payee!.visible).toBe("Acme⟨U+00A0⟩Ltd");
    expect(model("Аcme Ltd").warnings).toContain("mixed_script"); // a Cyrillic А in a Latin word
    expect(model("PаyPal").warnings).toContain("mixed_script"); // a Cyrillic а
    expect(model("ΑΒΕ").warnings).toContain("lookalike"); // Greek ΑΒΕ, read as "ABE"
    expect(model("САР").warnings).toContain("lookalike"); // Cyrillic САР, read as "CAP"
    expect(model("Ａcme Ltd").warnings).toContain("compat"); // a full-width Ａ
    expect(model("Acme ١٢ Ltd").warnings).toContain("digits");
    for (const w of ["space", "mixed_script", "lookalike", "compat", "digits"]) expect(MESSAGES.nl[`av.w.${w}` as keyof typeof MESSAGES.nl]).toBeTruthy();
  });
  it("a name wholly in another alphabet, and a plain Latin one, are names: no warning", () => {
    expect(model("Bergtex GmbH").warnings).toEqual([]);
    expect(model("ООО Ромашка").warnings).toEqual([]); // ООО Ромашка
    expect(model("Αθήνα ΑΕ").warnings).not.toContain("mixed_script"); // Αθήνα ΑΕ
    expect(model("Zeeland Logistiek B.V.").blocked).toEqual([]);
  });
  it("flags a word that mixes alphabets exactly as the repository's own check does (src/policy/scripts.ts mixedScriptWord)", () => {
    const names = ["Bergtex GmbH", "Аcme Ltd", "PаyPal", "Bеrgtex", "Ωmega", "Пловдиv", "Текстил Пловдив EOOD", "ООО Ромашка", "Αθήνα ΑΕ",
      "ABC株式会社", "サンプル株式会社", "삼성전자", "Acmeשלום", "Acme שלום", "Dubaiدبي", "מגן דוד", "Shopऋ", "Ｂergtex", "Zeeland Logistiek B.V.", "Ꭺcme", "Georgiaა", "Θessaly"];
    for (const n of names) expect(H.avFlags(n).includes("mixed_script"), n).toBe(mixedScriptWord(n) !== undefined);
  });

  it("names any other signed field with hidden characters, so it is read before signing", () => {
    const m = H.avModel({ kind: "supplier_payment", amount: "100.00", currency: "EUR", beneficiary_name: "Acme", account: "NL91\u200BABNA0417164300", invoice_no: "INV 1" }, "en");
    expect(m.odd).toEqual(["account", "invoice_no"]);
    expect(m.rows.find((r) => r.path === "account")!.flags).toContain("hidden");
  });
});

/** The rows the screen leaves open, and what it says of each line of a batch: words by key, or a field under its own name. */
interface Open { rows: { k?: string; raw?: string; text?: string; say?: [string, Record<string, string>]; time?: string; day?: string; each?: boolean; paths: string[] }[]; lines: { k: string; paths: string[] }[][] }
const openOf = (t: Record<string, unknown>, lang: "en" | "nl" = "en") => H.avOpen(t, H.avModel(t, lang), lang);
/** The same terms with one field at a path changed. */
function changed(t: Record<string, unknown>, path: string, to: unknown): Record<string, unknown> {
  const copy = structuredClone(t), parts = path.match(/[^.[\]]+/g)!;
  const at = parts.slice(0, -1).reduce<Record<string, unknown>>((v, k) => v[k] as Record<string, unknown>, copy);
  at[parts.at(-1)!] = to;
  return copy;
}

describe("what stays open under the amount and the payee, and what goes under 'All N signed fields'", () => {
  let one: Record<string, unknown>;
  beforeAll(async () => { const { v } = await read((await invoiceToPay(A)).id); one = { ...JSON.parse(v.canonical) as Record<string, unknown>, conversion: null }; });
  const converted = () => ({ ...one, conversion: { request_id: "c43edb88-d986-45b7-9934-f7d2a24f672d", quote_id: "q_10", client_rate: "1.0850", valid_to: "2099-12-26T06:56:17.612Z", buy_currency: "EUR", buy_amount: "1026.12", sell_currency: "USD", sell_amount: "1113.35" } });

  it("in words: the invoice, the fees, the way with its bank code, an exchange with its rate, and until when it can be signed", () => {
    expect(openOf(one).rows.map((r) => r.k)).toEqual(["av.invoice", "av.o.costs", "av.o.way", "av.o.until"]);
    const nl = openOf(converted(), "nl").rows;
    expect(nl.find((r) => r.k === "av.o.exchange")!.say).toEqual(["av.o.exchanged", { sell: "USD 1.113,35", buy: "EUR 1.026,12", rate: "1,0850" }]);
    expect(nl.find((r) => r.k === "av.o.costs")!.text).toBe("EUR 20,00");
    expect(nl.find((r) => r.k === "av.o.way")!.say![1]).toEqual({ way: String(one.method), bic: String(one.bic) });
    expect(nl.at(-1)).toMatchObject({ k: "av.o.until", time: one.expires_at });
    expect(nl.some((r) => r.raw)).toBe(false);
  });

  it("the terms themselves are not touched: every field is still in the whole list, in canonical order", () => {
    const m = H.avModel(one, "en");
    expect(canonicalTerms(rebuilt(m.rows))).toBe(canonicalTerms(one));
  });

  it("a field with a value nobody expects stays open under its own name, whichever field it is", () => {
    for (const terms of [one, converted()]) for (const [path, value] of leaves(terms)) {
      for (const odd of [value === null ? false : null, "something new", typeof value === "string" ? `${value}\u202E` : "x"]) {
        const t = changed(terms, path, odd), m = H.avModel(t, "en"), open = openOf(t);
        // Open: its own row, in words or raw, or the amount, the payee and the account at the top.
        const at = [...open.rows.flatMap((r) => r.paths), ...m.shown.map((x) => x.path)];
        expect(at, `${path} = ${odd}`).toContain(path);
      }
    }
  });

  it("a field this page does not know stays open, and so does one that changes who pays or who gets a fee", () => {
    expect(openOf({ ...one, paying_account: "acct_2" }).rows.find((r) => r.raw === "paying_account")).toMatchObject({ text: "acct_2" });
    expect(openOf({ ...one, vendor: "Somebody Else B.V." }).rows.find((r) => r.k === "av.vendor")).toMatchObject({ text: "Somebody Else B.V." });
    expect(openOf({ ...one, reference: "PAY-9" }).rows.find((r) => r.k === "av.reference")).toMatchObject({ text: "PAY-9" });
    expect(openOf({ ...one, attempt: "2" }).rows.find((r) => r.raw === "attempt")).toMatchObject({ text: "2" });
    expect(openOf({ ...one, test_money: false }).rows.find((r) => r.raw === "test_money")).toMatchObject({ text: "false" });
    const fee = openOf({ ...one, platform_fee: { amount: "1.00", currency: "EUR", bps: "10", to_account: "acct_purser", request_id: "r-1" } }).rows;
    expect(fee.find((r) => r.k === "av.o.fee")!.say).toEqual(["av.o.fee_to", { amount: "EUR 1.00", account: "acct_purser" }]);
    // The total the document names, when it is not the amount that is paid.
    expect(openOf({ ...one, document_total_line: "Total due 9.99" }).rows.some((r) => r.raw === "document_total_line")).toBe(true);
    // Another kind of approval than a payment: nothing is assumed about its fields.
    expect(openOf({ schema: "kit11.approval-terms/v3", kind: "policy_change", changes: [{ key: "limit", to: "500.00" }] }).rows.map((r) => r.raw)).toEqual(["changes[0].key", "changes[0].to", "kind"]);
  });

  it("a batch: what is the same for every payment once, what differs with its payment, and an unexpected line field open", () => {
    const line = (n: number, x: Record<string, unknown> = {}) => ({ proposal_id: `P-000${n}`, kind: "invoice_payment", terms_sha256: "a".repeat(64), terms: { ...one, amount: `${n}00.00`, document_total_line: `Total ${n}00,00`, ...x } });
    const batch = (...lines: ReturnType<typeof line>[]) => ({ schema: one.schema, tenant: one.tenant, policy_version: one.policy_version, kind: "payment_batch", proposal_id: "P-0009", expires_at: one.expires_at, count: String(lines.length), totals: { EUR: "300.00" }, test_money: true, lines });
    const same = openOf(batch(line(1), line(2)));
    expect(same.rows.map((r) => [r.k, r.each ?? false])).toEqual([["av.o.costs", true], ["av.o.way", true], ["av.o.until", false]]);
    expect(same.lines).toEqual([[], []]);
    const other = openOf(batch(line(1), line(2, { bic: "BYLADEM1001", surprise: "x" })));
    expect(other.lines.map((ls) => ls.map((r) => [r.k, r.paths.at(-1)]))).toEqual([[["av.o.way", "lines[0].terms.bic"]], [["av.o.way", "lines[1].terms.bic"]]]);
    expect(other.rows.find((r) => r.raw)).toMatchObject({ raw: "lines[1].terms.surprise", text: "x" });
    // A line that runs out at another moment than the batch, or a count that is not theirs: open.
    expect(openOf(batch(line(1), line(2, { expires_at: "2026-01-01T00:00:00Z" }))).rows.some((r) => r.raw === "lines[1].terms.expires_at")).toBe(true);
    expect(openOf({ ...batch(line(1), line(2)), count: "3" }).rows.some((r) => r.raw === "count")).toBe(true);
  });
});

describe("the terms route and the page", () => {
  it("another company reads none of the terms: its own engine holds no such proposal", async () => {
    const pr = await invoiceToPay(A);
    // The other company's approver asks for this company's proposal id: its own engine has none.
    const other = await c.req("GET", `/v1/engine/proposals/${pr.id}/terms`, { key: B.session });
    expect(other.status).toBe(404);
    expect(JSON.stringify(other.json)).not.toContain(pr.terms_sha256);
    expect((await read(pr.id)).status).toBe(200);
  });

  it("is a page of its own: its one script and style under the nonce, no script from anywhere, no frame, Trusted Types, nothing of the console", async () => {
    const r = await c.req("GET", "/approve/P-0001");
    expect(r.status).toBe(200);
    const csp = r.res.headers.get("content-security-policy")!;
    const n = /'nonce-([^']+)'/.exec(csp)![1]!;
    expect(csp).toBe(`${approveViewCsp(n)}; ${REPORT_TO}`);
    expect(csp).toMatch(/script-src 'nonce-[^']+';/);
    expect(csp).not.toMatch(/unsafe-|script-src[^;]*'self'|https?:/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(r.res.headers.get("x-frame-options")).toBe("DENY");
    const html = await r.res.text();
    expect(html).not.toMatch(/<script[^>]*\bsrc=/i);
    expect(html).not.toMatch(/<iframe|<form|<link rel="stylesheet"|<img/i);
    for (const m of html.matchAll(/<(script|style)\b[^>]*>/gi)) expect(m[0]).toContain(`nonce="${n}"`);
    // None of the console's other screens or helpers travel with it: no navigation, no assistant, no sign-in of its own.
    // One plain link leads to the console's sign-in, for a session that ended (test/approve-after-sign.test.ts).
    expect(html).not.toMatch(/data-nav|#\/overview|ask-button|signIn\(|cs\.nav\./);
    expect(html.match(/#\/sign-in/g)).toEqual(["#/sign-in"]);
    expect(html).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
    expect(approveViewId("/approve/P-0001")).toBe("P-0001");
    expect(approveViewId("/approve/../x")).toBeNull();
    expect(approveViewId("/approve/P-1/x")).toBeNull();
    expect((await c.req("GET", "/approve/a%2Fb")).status).toBe(404);
  });

  it("is served only where the cloud runs an engine", async () => {
    const plain = testCloud();
    try { expect((await plain.req("GET", "/approve/P-0001")).status).toBe(404); } finally { plain.close(); }
  });

  it("carries both languages' words for every key it uses", () => {
    const html = approveViewPage("n", { origin: ORIGIN, rpId: RP });
    const keys = new Set([...html.matchAll(/\bt\('((?:av|cs)\.[a-z0-9_.]+)'/g)].map((m) => m[1]!).filter((k) => !k.endsWith(".")));
    for (const prefix of ["av.why.", "av.b.", "av.w."]) for (const k of Object.keys(MESSAGES.en)) if (k.startsWith(prefix)) keys.add(k);
    expect(keys.size).toBeGreaterThan(30);
    for (const k of keys) {
      expect(MESSAGES.en[k as keyof typeof MESSAGES.en], k).toBeTruthy();
      expect(MESSAGES.nl[k as keyof typeof MESSAGES.nl], k).toBeTruthy();
      expect(html).toContain(`"${k}":`);
    }
  });
});
