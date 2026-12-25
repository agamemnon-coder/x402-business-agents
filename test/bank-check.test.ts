// The bank's own check (24 Dec 2026, src/bankcheck/check.ts): a bank gets a payment file, the proof beside it and a card
// it was given before, and answers PAY or REFUSE. Refusals first: each test changes one thing.
// Breaks if one changed cent, digit, name or account is paid, if a key inside the proof is trusted, if one person counts
// for two, if a rejection or a raw-hash signature passes as an approval, if a payment is taken twice or too late, or if a
// file that is not one plain euro payment is read at all.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BANK_CHECK_CSP, BANK_CHECK_PAGE } from "../src/servers/dashboard.js";
import { BANK_BUTTONS, BANK_CHECK_LIMITS, BANK_STEPS, EXAMPLE_LATE, EXAMPLE_NOW } from "../src/redesign/bankCheck.js";
import { beforeAll, describe, expect, it } from "vitest";
import { bankCheck, type BankCard, type BankProof, type BankVerdict } from "../src/bankcheck/check.js";
import { NODE_DEPS } from "../src/bankcheck/node.js";
import { BANK_SAMPLE, makeBankSample, SAMPLE_INVOICE, signatureOf } from "../scripts/bank-check-sample.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { rejectionSha256, termsHash, type Terms } from "../src/lib/terms.js";
import { TEST_IBANS } from "../src/config/testIbans.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { pain001, type BankFileTerms } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankCheckScreen } from "./support/bankCheckScreen.js";

const OTHER_IBAN = "DE75512108001245126199"; // a published example, valid by mod 97
let xml: string, proof: BankProof, card: BankCard, phone: FakeAuthenticator, now: string;
beforeAll(async () => { const s = await makeBankSample(); ({ xml, proof, card, phone, now } = s); });

const run = (o: { xml?: string; proof?: unknown; card?: unknown; now?: string; seen?: string[] } = {}): Promise<BankVerdict> =>
  bankCheck({ xml: o.xml ?? xml, proof: o.proof ?? proof, card: o.card ?? card, now: o.now ?? now, seen: o.seen ?? [] }, NODE_DEPS);
const refused = async (p: Promise<BankVerdict>, code: string, words: RegExp) => {
  const v = await p;
  expect({ verdict: v.verdict, code: v.code }).toEqual({ verdict: "REFUSE", code });
  expect(v.reason).toMatch(words);
  expect(v.remember).toEqual([]);
};
const swap = (from: string, to: string) => { expect(xml).toContain(from); return xml.replaceAll(from, to); };
/** The payment with other terms, signed again by these phones: what an honest second payment would be. */
function signedAgain(change: Partial<BankFileTerms>, phones: FakeAuthenticator[], iban = "DE89370400440532013000"): { xml: string; proof: BankProof } {
  const terms = { ...(proof.terms as unknown as BankFileTerms), ...change } as BankFileTerms;
  const hash = termsHash(terms as unknown as Terms);
  return { xml: pain001(terms, hash, now, iban).xml, proof: { ...proof, terms: terms as unknown as BankProof["terms"], terms_sha256: hash, signatures: phones.map((p) => signatureOf(p, challengeFor(hash))) } };
}

describe("changed after signing: refused", () => {
  it("one cent more in the file", () => refused(run({ xml: swap("1850.00", "1850.01") }), "changed", /amount was changed after signing.*1850\.00.*1850\.01/i));
  it("one cent more in one place only: the sum no longer fits", () => refused(run({ xml: xml.replace("<CtrlSum>1850.00", "<CtrlSum>1850.01") }), "changed", /sum/i));
  it("one digit of the payee's IBAN", () => refused(run({ xml: swap("DE89370400440532013000", "DE89370400440532013001") }), "changed", /IBAN was changed after signing/i));
  it("another valid IBAN", () => refused(run({ xml: swap("DE89370400440532013000", OTHER_IBAN) }), "changed", /IBAN was changed after signing/i));
  it("another payee name", () => refused(run({ xml: swap("Bergtex Textil GmbH", "Bergtex Handel GmbH") }), "changed", /payee's name was changed/i));
  it("another BIC", () => refused(run({ xml: swap("COBADEFFXXX", "DEUTDEFFXXX") }), "changed", /payee's bank was changed/i));
  it("another day", () => refused(run({ xml: xml.replace(/<Dt>[^<]+/, "<Dt>2027-01-15") }), "changed", /day was changed/i));
  it("another currency", () => refused(run({ xml: swap('Ccy="EUR"', 'Ccy="USD"') }), "changed", /currency was changed/i));
  it("another message id, or another hash in the remittance", async () => {
    await refused(run({ xml: xml.replace(/<MsgId>PURSER-./, "<MsgId>PURSER-z") }), "changed", /message id/i);
    await refused(run({ xml: xml.replace(proof.terms_sha256, "0".repeat(64)) }), "changed", /message to the payee/i);
  });
  it("the terms changed with the file: they no longer hash to what was signed", () => {
    const terms = { ...proof.terms, amount: "1850.01" };
    return refused(run({ xml: swap("1850.00", "1850.01"), proof: { ...proof, terms } }), "terms", /not the terms that were signed/i);
  });
  it("the terms, the hash and the file all changed: the signature is over other terms", () => {
    const again = signedAgain({ amount: "1850.01" }, []);
    return refused(run({ xml: again.xml, proof: { ...again.proof, signatures: proof.signatures } }), "signature", /signature/i);
  });
});

describe("the card decides who may sign, never the proof", () => {
  it("another company account than the card names, in the file alone and in the signed terms too", async () => {
    await refused(run({ xml: swap("NL91ABNA0417164300", "NL20INGB0001234567") }), "changed", /account to pay from/i);
    const again = signedAgain({ debtor: { ...(proof.terms as unknown as BankFileTerms).debtor, iban: "NL20INGB0001234567" } }, [phone]);
    await refused(run(again), "account", /not from the account on the card/i);
  });
  it("a key the bank does not know, also when the proof brings that key along", async () => {
    const stranger = new FakeAuthenticator();
    const sig = signatureOf(stranger, challengeFor(proof.terms_sha256));
    await refused(run({ proof: { ...proof, signatures: [sig] } }), "key", /not on the card/i);
    await refused(run({ proof: { ...proof, signatures: [{ ...sig, public_key: stranger.publicJwk }], public_key: stranger.publicJwk } }), "key", /not on the card/i);
    // The stranger under the known key's name: the bank checks with its own copy of the key.
    await refused(run({ proof: { ...proof, signatures: [{ ...sig, credential_id: phone.credentialId, public_key: stranger.publicJwk }] } }), "signature", /signature/i);
  });
  it("a signature made on another site", () => {
    const sig = signatureOf(phone, challengeFor(proof.terms_sha256), { rpId: "evil.example", origin: "https://evil.example" });
    return refused(run({ proof: { ...proof, signatures: [sig] } }), "signature", /./);
  });
  it("a signature without Face ID, a fingerprint or a PIN", () => {
    const sig = signatureOf(phone, challengeFor(proof.terms_sha256), { userVerified: false });
    return refused(run({ proof: { ...proof, signatures: [sig] } }), "signature", /verif/i);
  });
  it("a rejection used as an approval, and a signature over the bare hash", async () => {
    await refused(run({ proof: { ...proof, signatures: [signatureOf(phone, challengeFor(rejectionSha256(proof.terms_sha256)))] } }), "signature", /./);
    await refused(run({ proof: { ...proof, signatures: [signatureOf(phone, Buffer.from(proof.terms_sha256, "hex").toString("base64url"))] } }), "signature", /./);
  });
  it("no signature at all", () => refused(run({ proof: { ...proof, signatures: [] } }), "proof", /signature/i));
  it("one person where two are needed, also when that person signs twice or with two keys", async () => {
    const one = signedAgain({ amount: "12500.00" }, [phone]);
    await refused(run(one), "signers", /2 people.*1/i);
    await refused(run({ ...one, proof: { ...one.proof, signatures: [one.proof.signatures[0]!, one.proof.signatures[0]!] } }), "signers", /2 people.*1/i);
    const second = new FakeAuthenticator();
    const both = signedAgain({ amount: "12500.00" }, [phone, second]);
    const key = { credential_id: second.credentialId, public_key: second.publicJwk };
    await refused(run({ ...both, card: { ...card, keys: [...card.keys, { ...key, person: card.keys[0]!.person }] } }), "signers", /2 people.*1/i);
    expect((await run({ ...both, card: { ...card, keys: [...card.keys, { ...key, person: "Owner" }] } })).verdict).toBe("PAY");
  });
});

describe("once, and in time", () => {
  it("the same payment twice", async () => {
    const first = await run();
    expect(first.verdict).toBe("PAY");
    await refused(run({ seen: first.remember }), "twice", /already/i);
  });
  it("the same bill, signed again with another day: still one payment", async () => {
    const first = await run();
    const again = signedAgain({ requested_execution_date: "2026-12-04" }, [phone]);
    expect(again.proof.terms_sha256).not.toBe(proof.terms_sha256);
    await refused(run({ ...again, seen: first.remember }), "twice", /already/i);
  });
  it("after the time the signature is good for, at that very moment too, and with no clock", async () => {
    const end = String(proof.terms.expires_at);
    await refused(run({ now: end }), "expired", /expired/i);
    await refused(run({ now: new Date(Date.parse(end) + 86_400_000).toISOString() }), "expired", /expired/i);
    await refused(run({ now: "yesterday" }), "input", /clock/i);
    expect((await run({ now: new Date(Date.parse(end) - 1000).toISOString() })).verdict).toBe("PAY");
  });
});

describe("only one plain euro payment is read at all", () => {
  const tx = () => /<CdtTrfTxInf>.*<\/CdtTrfTxInf>/s.exec(xml)![0];
  it("two payments in one file, whatever the count says", async () => {
    await refused(run({ xml: xml.replace(tx(), tx() + tx()) }), "file", /more than one payment/i);
    const pmt = /<PmtInf>.*<\/PmtInf>/s.exec(xml)![0];
    await refused(run({ xml: xml.replace(pmt, pmt + pmt) }), "file", /more than one payment/i);
  });
  it.each([
    ["cut short", () => xml.slice(0, 400)],
    ["not XML", () => "hello"],
    ["empty", () => ""],
    ["a document type", () => xml.replace("<Document", '<!DOCTYPE x [<!ENTITY a "1">]><Document')],
    ["an entity", () => xml.replace("Bergtex", "&#66;ergtex")],
    ["a comment", () => xml.replace("<GrpHdr>", "<!-- 1 --><GrpHdr>")],
    ["CDATA", () => xml.replace("Bergtex Textil GmbH", "<![CDATA[Bergtex Textil GmbH]]>")],
    ["a second instruction to the reader", () => xml.replace("<GrpHdr>", "<?go?><GrpHdr>")],
    ["text after the end", () => `${xml}more`],
    ["a second root", () => xml + xml.slice(xml.indexOf("<Document"))],
    ["another schema", () => xml.replace("pain.001.001.09", "pain.008.001.08")],
    ["an attribute nobody asked for", () => xml.replace("<CdtrAcct>", '<CdtrAcct x="1">')],
    ["a prefix", () => xml.replace("<GrpHdr>", "<a:GrpHdr>")],
  ])("%s", (_name, f) => refused(run({ xml: f() }), "file", /./));
  it("a field Purser never writes: an ultimate debtor, a second name", async () => {
    await refused(run({ xml: xml.replace("<ChrgBr>", "<UltmtDbtr><Nm>Someone</Nm></UltmtDbtr><ChrgBr>") }), "file", /UltmtDbtr/);
    await refused(run({ xml: xml.replace("<Cdtr><Nm>", "<Cdtr><Nm>Someone</Nm><Nm>") }), "file", /twice/);
  });
  it("a field left out", () => refused(run({ xml: xml.replace(/<EndToEndId>[^<]*<\/EndToEndId>/, "") }), "file", /EndToEndId/));
  it("more than 256 KB, before it is read", () => refused(run({ xml: xml + " ".repeat(262_144) }), "file", /256 KB/));
  it.each<[string, unknown]>([["nothing", null], ["a text", "x"], ["another kind of file", { proof: "x" }], ["a number in the terms", "number"]])("a proof that is %s", (_n, p) =>
    refused(run({ proof: p === "number" ? { ...proof, terms: { ...proof.terms, amount: 1850 } } : p ?? "" }), "proof", /./));
  it("terms of another kind of payment", () => refused(run({ proof: { ...proof, terms: { ...proof.terms, kind: "invoice_payment" } } }), "proof", /./));
  it.each<[string, (c: BankCard) => unknown]>([
    ["no keys", (c) => ({ ...c, keys: [] })], ["no rule", (c) => ({ ...c, rule: undefined })], ["zero people", (c) => ({ ...c, rule: { ...c.rule, signers: 0 } })],
    ["a limit that is no amount", (c) => ({ ...c, rule: { ...c.rule, up_to: "a lot" } })], ["one key twice", (c) => ({ ...c, keys: [...c.keys, { ...c.keys[0]!, person: "Someone else" }] })],
  ])("a card with %s", (_n, f) => refused(run({ card: f(card) }), "card", /card/i));
});

describe("and the payment as it was signed", () => {
  it("PAY, with what was compared and what to remember", async () => {
    const v = await run();
    expect(v.verdict).toBe("PAY");
    expect(v.code).toBe("ok");
    expect(v.compared.every((c) => c.same)).toBe(true);
    expect(v.compared.map((c) => c.field)).toEqual(expect.arrayContaining(["amount", "currency", "payee_name", "payee_iban", "payee_bic", "payer_iban", "day"]));
    expect(v.remember.length).toBeGreaterThanOrEqual(3);
    expect(v.signers).toEqual([card.keys[0]!.person]);
  });
  it("the same file, laid out on more lines, is the same payment", async () => {
    expect((await run({ xml: xml.replace(/></g, ">\n  <") })).verdict).toBe("PAY");
  });
  it("the sample in docs/bank-check is a payment this check pays, with published test IBANs only and no private key", async () => {
    const read = (f: string) => readFileSync(new URL(`../docs/bank-check/${f}`, import.meta.url), "utf8");
    const s = { xml: read("payment.xml"), proof: JSON.parse(read("proof.json")) as BankProof, card: JSON.parse(read("card.json")) as BankCard };
    expect((await run({ ...s, now: BANK_SAMPLE.now })).verdict).toBe("PAY");
    const other = JSON.parse(read("proof-other-signer.json")) as BankProof;
    await refused(run({ ...s, proof: other, now: BANK_SAMPLE.now }), "key", /not on the card/i);
    // The signed terms name the invoice by the SHA-256 of the file beside them.
    expect(read("invoice.txt")).toBe(SAMPLE_INVOICE);
    expect(s.proof.terms.evidence).toEqual([{ type: "invoice", ref: "BTX-2026-12", sha256: createHash("sha256").update(read("invoice.txt")).digest("hex") }]);
    const all = ["invoice.txt", "payment.xml", "proof.json", "card.json", "proof-other-signer.json"].map(read).join("\n");
    const ibans = all.match(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g)!;
    for (const i of ibans) expect(TEST_IBANS.map((t) => t.iban)).toContain(i);
    expect(all).not.toMatch(/"d"\s*:|PRIVATE KEY/);
    expect(ibanSha("DE89370400440532013000")).toBe((s.proof.terms as unknown as BankFileTerms).creditor.iban_sha256);
  });
});

describe("npm run bank-check", () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/cli/bankCheck.ts", ...args], { encoding: "utf8", cwd: new URL("..", import.meta.url) });
  const f = (n: string) => `docs/bank-check/${n}`;
  it("says REFUSE and exits 1 for a changed file, 2 when a file cannot be read, and 0 with PAY for the sample", () => {
    const dir = mkdtempSync(join(tmpdir(), "bank-check-"));
    writeFileSync(join(dir, "changed.xml"), readFileSync(new URL("../docs/bank-check/payment.xml", import.meta.url), "utf8").replaceAll("1850.00", "1850.01"));
    const bad = cli(join(dir, "changed.xml"), f("proof.json"), f("card.json"), "--now", BANK_SAMPLE.now);
    expect(bad.status, bad.stderr).toBe(1);
    expect(bad.stdout).toMatch(/^REFUSE/m);
    expect(cli("none.xml", f("proof.json"), f("card.json")).status).toBe(2);
    expect(cli().status).toBe(2);
    const seen = join(dir, "seen.txt");
    const ok = cli(f("payment.xml"), f("proof.json"), f("card.json"), "--now", BANK_SAMPLE.now, "--seen", seen);
    expect(ok.stdout + ok.stderr).toMatch(/^PAY/m);
    expect(ok.status).toBe(0);
    const twice = cli(f("payment.xml"), f("proof.json"), f("card.json"), "--now", BANK_SAMPLE.now, "--seen", seen);
    expect(twice.status).toBe(1);
    expect(twice.stdout).toMatch(/already/);
  }, 60_000);
  it("is a command of the repository", () => {
    expect(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts["bank-check"]).toBe("tsx src/cli/bankCheck.ts");
  });
});

describe("/bank-check, the page (test/browser/bank-check.check.ts presses the buttons in a real browser, by hand)", () => {
  const main = /<main[\s\S]*<\/main>/.exec(BANK_CHECK_PAGE)![0];
  it("can send nothing, and carries no inline style", () => {
    expect(BANK_CHECK_CSP).toContain("connect-src 'none'");
    expect(BANK_CHECK_CSP).not.toMatch(/unsafe/);
    expect(main).not.toMatch(/\sstyle=|type="file"/);
  });
  it("runs the command's own source on the committed example, at the example's clock", () => {
    expect(BANK_CHECK_PAGE).toContain("async function bankCheck(");
    expect(BANK_CHECK_PAGE).toContain("function verifyReceiptWeb(");
    expect(EXAMPLE_NOW).toBe(BANK_SAMPLE.now);
    const proof2 = JSON.parse(readFileSync(new URL("../docs/bank-check/proof.json", import.meta.url), "utf8")) as BankProof;
    expect(BANK_CHECK_PAGE).toContain(proof2.terms_sha256);
    expect(Date.parse(EXAMPLE_LATE)).toBeGreaterThan(Date.parse(String(proof2.terms.expires_at)));
    expect((Date.parse(String(proof2.terms.expires_at)) - Date.parse(BANK_SAMPLE.signedAt)) / 60_000).toBe(20); // "good for 20 minutes"
  });
  // The page's own script, as served, on the committed example: a stand-in for the page's elements, Node's WebCrypto.
  it("its script says PAY for the example, before anything is pressed", async () => {
    const s = await bankCheckScreen(BANK_CHECK_PAGE);
    expect(s.now()).toMatchObject({ says: "PAY", word: "PAY", code: "ok", pressed: [], steps: ["ok", "ok", "ok", "ok", "ok", "ok"] });
    expect(s.now().shown).toMatchObject({ "bc-amount": ["", "€1,850.00"], "bc-iban": ["", "DE89 3704 0044 0532 0130 00"], "bc-seen": ["", "no"] });
  });
  it.each<[id: string, code: string, step: number, why: RegExp, row: string, was: string, is: string]>([
    ["cent", "changed", 3, /amount was changed after signing.*1850\.00.*1850\.01/i, "bc-amount", "€1,850.00", "€1,850.01"],
    ["iban", "changed", 3, /IBAN was changed after signing/i, "bc-iban", "DE89 3704 0044 0532 0130 00", "DE75 5121 0800 1245 1261 99"],
    ["key", "key", 1, /not on the card/i, "bc-key", "Finance director", "a key the bank does not know"],
    ["twice", "twice", 5, /already/i, "bc-seen", "no", "yes, once"],
    ["late", "expired", 4, /expired/i, "bc-clock", "10:10", "10:21"],
  ])("its script says REFUSE after the button %s, at its own step, and PAY when pressed again", async (id, code, step, why, row, was, is) => {
    const s = await bankCheckScreen(BANK_CHECK_PAGE);
    await s.press(id);
    const r = s.now();
    expect(r).toMatchObject({ says: "REFUSE", word: "REFUSE", code, pressed: [id] });
    expect(r.why).toMatch(why);
    expect(r.steps).toEqual(BANK_STEPS.map((_, i) => (i < step ? "ok" : i === step ? "no" : "")));
    expect(r.shown[row]).toEqual([was, is]);
    // Nothing else on the screen changed.
    expect(Object.entries(r.shown).filter(([k, [old]]) => k !== row && old !== "")).toEqual([]);
    await s.press(id);
    expect(s.now()).toMatchObject({ says: "PAY", code: "ok", pressed: [] });
  });
  it("two buttons after each other: the last one counts, from the untouched example", async () => {
    const s = await bankCheckScreen(BANK_CHECK_PAGE);
    await Promise.all([s.press("cent"), s.press("late")]);
    expect(s.now()).toMatchObject({ says: "REFUSE", code: "expired", pressed: ["late"] });
    expect(s.now().shown["bc-amount"]).toEqual(["", "€1,850.00"]);
  });
  it("shows the IBAN in groups of four, and says the command needs a copy of the code", () => {
    expect(main).toContain("DE89 3704 0044 0532 0130 00");
    expect(main).toMatch(/In <a href="https:\/\/github\.com\/[^"]+">a copy of the code<\/a>, after <code>npm ci<\/code>:/);
  });
  it("has the five buttons, and says what it is not", () => {
    expect(BANK_BUTTONS.map(([, l]) => l)).toEqual(["Change one cent", "Change the IBAN", "Swap the key", "Send it twice", "Let it expire"]);
    expect(main).toContain("No bank runs this today.");
    expect(BANK_CHECK_LIMITS.join(" ")).toMatch(/Changed after signing: refused\..*false words.*EBICS.*Never send this example to a real bank/s);
    const readme = readFileSync(new URL("../docs/bank-check/README.md", import.meta.url), "utf8");
    for (const words of [main, readme]) {
      expect(words).not.toMatch(/quantum-proof|\bpartner|certified|endorsed|unique|no other|have not found|even if Purser/i);
      expect(words).toMatch(/EBICS/);
    }
  });
});
