// A bill paid from the company's own bank, in Chromium with real passkey ceremonies (a virtual authenticator that holds the
// owner's sign-in and approval passkeys): the account in Settings, the choice on the bill, the signature, the file that is
// "ready, not paid yet", its download, and the bank's statement. The page never says "paid". Laptop and phone, light and
// dark, no page wider than its screen. The refusals of the engine one by one: test/cloud-own-bank.test.ts.
// Run: npx tsx test/browser/own-bank.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { bankFileIds } from "../../src/payouts/bankFile.js";
import type { DB } from "../../src/db/open.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, testCloud } from "../support/cloud.js";
import { bankDay, fill } from "../support/bankFileLedger.js";
import { smallTaps } from "./tapTargets.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

let ledger!: DB;
const c = testCloud({ engine: true, onLedger: (_id, l) => { ledger = l; } });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session, OWN = "BE68539007547034", REAL = "NL02ABNA0123456789";
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
const phone = new FakeAuthenticator("platform");
const start = await c.req("POST", "/v1/engine/passkey/start", { key });
await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
const bill = async (): Promise<string> => {
  const r = await c.req("POST", "/v1/engine/samples/clean", { key, headers: { origin: c.env.origin } });
  await c.env.engine!(t.id).sync();
  const i = r.json.invoice as { id: string; status: string; payable: boolean; findings: unknown };
  if (!i.payable) throw new Error(`the bill is not payable: ${JSON.stringify([i.status, i.findings])}`);
  return i.id;
};
const DEBIT = readFileSync(new URL("../fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const statement = (id: string, over: { AMOUNT?: string } = {}): string => {
  const f = ledger.prepare("SELECT b.terms_sha256, b.request_id, i.extracted_json AS read FROM bank_files b JOIN proposals p ON p.proposal_id = b.proposal_id JOIN invoices i ON i.invoice_no = json_extract(p.terms_json, '$.invoice_no') JOIN ap_invoices a ON a.proposal_id = b.proposal_id WHERE a.id = ?").get(id) as { terms_sha256: string; request_id: string; read: string };
  const read = JSON.parse(f.read) as { iban: string; amount: string };
  return fill(DEBIT, { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN, AMOUNT: read.amount, CREDITOR_IBAN: read.iban, MSG_ID: `STMT-${id}`, REF: `REF-${id}`, DAY: bankDay(), ...over });
};

const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const clerk = await addPerson(c, "veldhoven-bikes", t.session, "clerk", "Clara");
let signs = 1000, first = true;

for (const w of [1440, 390]) for (const scheme of ["light", "dark"] as const) {
  const at = `${w} ${scheme}`, small = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
  // The cloud answers every request to its own address (a passkey signs for that address); nothing else is asked.
  await ctx.route("**/*", async (route) => {
    const r = route.request();
    if (!r.url().startsWith(ORIGIN)) return route.abort();
    const res = await handle(new Request(r.url(), { method: r.method(), headers: await r.allHeaders(), ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) }), c.env);
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  signs += 1000; // each window's authenticator counts on from the last one's
  const b64 = (s: string) => Buffer.from(s, "base64url").toString("base64");
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: b64(t.ownerPasskey.credential_id), isResidentCredential: true, rpId: RP, userHandle: Buffer.from(t.owner).toString("base64"), privateKey: t.ownerPasskey.pk.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), signCount: signs } });
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: b64(phone.credentialId), isResidentCredential: false, rpId: RP, privateKey: b64(phone.exportKey().pkcs8), signCount: signs } });
  const shot = async (name: string, sel?: string) => { if (!shots) return; if (sel) await p.locator(sel).evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForTimeout(200); await p.screenshot({ path: join(shots, `portal-own-bank-${name}-${w}-${scheme}.png`) }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`); };
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel); await p.waitForTimeout(400); };
  const text = async (sel: string) => ((await p.textContent(sel)) ?? "").replace(/\u00a0/g, " ");
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });

  const id = await bill();
  if (first) {
    await open(`invoices/${id}`, "#own-bank-pay a");
    ok((await p.getAttribute("#own-bank-pay a", "href")) === "#/settings?at=own-bank" && (await p.locator("#own-bank-pay .btn").count()) === 0, `${at}: with no account set there is a way to set it and nothing to press`);
    await shot("not-set", "#own-bank-pay");
  }
  // Two steps: the account typed, then read back in full, and only then the passkey over exactly that account.
  const save = async (iban: string, bic: string) => { await p.fill("#own-iban", iban); await p.fill("#own-bic", bic); await p.click("#own-next"); await p.waitForSelector("#own-save"); };
  if (first) { // From Connections, Your bank: its own row leads to the same form.
    await open("connections", ".cx-door");
    await p.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>("#view details.door, #view details.cx-door")) d.open = true; });
    ok(/Not set up yet/.test(await text(".cx-own")), `${at}: Connections has the company's own bank, not set up yet`);
    await p.click(".cx-own .btn"); await p.waitForSelector("#own-bank");
    ok(/#\/connections\/own-bank$/.test(p.url()), `${at}: "Set it up" opens the account's form`);
  } else await open("settings?at=own-bank", "#own-bank");
  if (first) {
    await p.click("#own-bank-change"); await p.fill("#own-iban", REAL); await p.fill("#own-bic", "ABNANL2A"); await p.click("#own-next");
    await p.waitForSelector("#own-bank [role=status] > *");
    ok(/test IBANs only/.test(await text("#own-bank [role=status]")) && (await p.locator("#own-save").count()) === 0, `${at}: a real-shaped account is refused with the reason, before the step that asks for Face ID (${await p.locator("#own-save").count()}) (${(await text("#own-bank [role=status]")).slice(0, 60)})`);
    await shot("refused-early", "#own-bank");
    await save("BE68 5390 0754 7034", "GKCCBEBB"); await shot("settings-sure", "#own-bank"); await p.click("#own-save");
    await p.waitForSelector("#own-bank-change");
  }
  const set = await text("#own-bank");
  ok(set.includes("account ending 7034") && !/BE68/.test(set.replace("BE68 5390 0754 7034", "")) && !(await p.evaluate((x) => document.documentElement.outerHTML.includes(x), OWN)), `${at}: Settings shows the account by its last four digits only`);
  await narrow("Settings"); await shot("settings", "#own-bank");
  if (!first) { await p.click("#own-bank-change"); await p.waitForSelector("#own-next"); await narrow("the account's form"); await shot("settings-form", "#own-bank"); }
  first = false;

  await open(`invoices/${id}`, "#own-bank-pay .btn");
  await shot("choose", "#own-bank-pay"); await narrow("the choice");
  await p.click("#own-bank-pay .btn");
  await p.waitForSelector("#pay .btn.sign");
  const card = await text("#pay");
  ok(/Not checked with their bank/.test(card) && /test file for your own bank/.test(card) && !/stand-in bank/.test(card), `${at}: before signing the card says the name is not checked and that it becomes a test file`);
  await shot("sign", "#pay-seal"); await narrow("the terms to sign");
  await p.click("#pay .acts .btn.sign");
  await p.waitForSelector('#own-bank-file[data-state="filed"]').catch(async () => { console.log("     ", (await text("#pay")).slice(0, 600)); throw new Error("no file"); });
  await p.waitForTimeout(900);
  ok(/^File ready, not confirmed yet/.test(await text("#own-bank-file")) && /Do not upload it to a real bank/.test(await text("#own-bank-file")), `${at}: signed, the card says the file is ready, not paid yet, and is a test file`);
  await shot("filed-now", "#own-bank-file"); await narrow("the card once signed");

  await open(`invoices/${id}`, '#own-bank-file[data-state="filed"]');
  ok(/^File ready, not confirmed yet\./.test(await text(".dhead .dst")) && !/Paid on|Sent, waiting for the bank|Waits for a signature/.test(await text("#view")), `${at}: the page's head says it too, and nothing says paid, sent or waiting for a signature`);
  await p.waitForSelector("#happened li", { state: "attached" });
  await p.click("details.inv-rest > summary"); // everything on record: closed until asked for
  ok(/The test file was made, not paid yet/.test(await text("#happened")), `${at}: what happened names the file`);
  ok(!(await p.evaluate((x) => document.documentElement.outerHTML.includes(x), OWN)), `${at}: the page does not carry the full account number`);
  await shot("filed"); if (shots) await shot("file-card", "#own-bank-file");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#own-bank-file [data-act=file]")]);
  const xml = readFileSync((await dl.path())!, "utf8");
  ok(/^TEST-/.test(dl.suggestedFilename()) && xml.includes(`<IBAN>${OWN}</IBAN>`) && /<InstdAmt Ccy="EUR">\d+\.\d\d</.test(xml), `${at}: the approver downloads the file (${dl.suggestedFilename()})`);

  await p.getByRole("button", { name: "Check it yourself" }).click();
  await p.waitForFunction(() => /The passkey signature matches|matches/i.test(document.querySelector("#view")!.textContent!) || document.querySelector(".note.bad"), null, { timeout: 8000 }).catch(() => undefined);
  await p.waitForTimeout(300); if (shots) await shot("checked");
  const q = await ctx.newPage(); // the clerk's own window
  await q.goto(`${ORIGIN}/healthz`);
  await q.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: clerk.session, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  await q.goto(`${ORIGIN}/#/invoices/${id}`); await q.waitForSelector("#own-bank-file[data-state]");
  const clerks = (await q.textContent("#own-bank-file")) ?? "";
  ok((await q.locator("#own-bank-file [data-act]").count()) === 0 && /Only the person who signs payments can download the file/.test(clerks), `${at}: a clerk reads the state, with no file and no statement to add${/Only/.test(clerks) ? "" : ` (${clerks.slice(0, 300)})`}`);
  await q.close();

  await open("", "#td-file");
  ok(/File ready, not confirmed yet/.test(await text("#td-file")) && !(await p.$$eval("#td-need a", (l) => l.map((a) => a.getAttribute("href")))).includes(`#/invoices/${id}`), `${at}: Home lists it as not paid yet, and not as something to sign`);
  await narrow("Home"); await shot("home", "#td-file");
  await open("invoices?f=bank_file", "a.row.s-bank_file");
  ok(/File ready, not confirmed yet/.test(await text("a.row.s-bank_file")), `${at}: the list says so too`);
  await narrow("the list"); await shot("list");

  await open(`invoices/${id}`, '#own-bank-file[data-state="filed"]');
  const give = async (body: string) => { await p.setInputFiles("#own-bank-file input[type=file]", { name: "statement.xml", mimeType: "application/xml", buffer: Buffer.from(body) }); await p.waitForSelector("#own-bank-file [role=status] > *"); await p.waitForTimeout(500); };
  await give("<Document>not a statement</Document>");
  ok(/Nothing was recorded/.test(await text("#own-bank-file [role=status]")) && (await p.getAttribute("#own-bank-file", "data-state")) === "filed", `${at}: a file that is no statement changes nothing (${await text("#own-bank-file [role=status]")})`);
  const taps = small ? await smallTaps(p, ["#own-bank-file"]) : [];
  ok(!taps.length, `${at}: its controls are high enough to tap${taps.length ? ` (${JSON.stringify(taps)})` : ""}`);
  // One cent more than was signed. Less would be a part the bank paid, and then the file stays closed (partPaidCents).
  const signed = (ledger.prepare("SELECT total FROM ap_invoices WHERE id = ?").get(id) as { total: string }).total;
  const more = (Math.round(Number(signed) * 100) + 1) / 100, wrong = { AMOUNT: more.toFixed(2) };
  await give(statement(id, scheme === "dark" ? wrong : {}));
  const state = await p.getAttribute("#own-bank-file", "data-state"), say = await text("#own-bank-file");
  if (scheme === "dark") ok(state === "check" && /not the amount that was signed/.test(say) && !/Your bank booked it/.test(await text("#view")), `${at}: one cent more on the statement is said as such, never as booked`);
  else ok(state === "booked" && /^Your bank booked it on /.test(say) && /books do not follow your bank statement yet/.test(say) && /^Your bank booked it on /.test(await text(".dhead .dst")) && !/Paid on/.test(await text("#view")), `${at}: the statement says the bank booked it, and the page says the books do not follow yet (${say.slice(0, 40)})`);
  await shot(state === "check" ? "check" : "booked"); if (shots) await shot("statement-card", "#own-bank-file");
  await narrow("the page after the statement");
  ok((await p.locator("#own-bank-file [data-act=file]").count()) === 0, `${at}: after the bank's answer the file is not offered again`);
  if (state === "check") { // One mistaken statement does not leave the bill there for ever: an owner says what the bank said.
    const said = small ? "not_paid" : "paid";
    ok((await p.locator("#own-bank-file [data-act=clear_check]").count()) === 2, `${at}: the check asks what the bank said, with two answers`);
    await p.click(`#own-bank-file [data-act=clear_check][data-answer=${said}]`); await p.fill("#ho-text", "I called the bank about this line."); await p.locator("#own-bank-file .ho-form .btn.primary").click();
    await p.waitForSelector("#own-bank-file .ho-form .btn.sign");
    const step = await text("#own-bank-file .ho-form");
    ok((await p.locator("#own-bank-file .ho-frees li").count()) === 1 && step.includes(`${more.toLocaleString("en-US", { minimumFractionDigits: 2 })} on `) && /not the amount that was signed/.test(step) && (said === "paid" ? /your bank paid/ : /did not pay.*pays it twice/).test(step), `${at}: before Face ID it shows the line and what is recorded`);
    await narrow("the answer to sign"); await shot("clear", "#own-bank-file"); await p.locator("#own-bank-file .ho-form .btn.sign").click();
    await p.waitForSelector('#own-bank-file:not([data-state="check"])');
    const now = await p.getAttribute("#own-bank-file", "data-state"), card2 = await text("#own-bank-file"), offered = await p.locator("#own-bank-file [data-act=file]").count();
    if (said === "paid") ok(now === "confirmed" && /^Your bank paid it, an owner recorded/.test(card2) && !/not paid yet/.test(card2) && offered === 0, `${at}: "the bank paid it" never reads not paid yet, and the file is not offered`);
    else ok(now === "filed" && offered === 1 && /may still hold the first file/.test(card2), `${at}: "the bank did not pay it" offers the file again, with the warning above it`);
    await shot("cleared", "#own-bank-file");
    if (said === "not_paid") { // Said by mistake: an owner puts it right, and then nothing offers the file any more.
      const late = p.locator("#own-bank-file [data-act=clear_check]");
      ok((await late.count()) === 1 && /The bank paid it after all/.test(await late.innerText()), `${at}: only "paid after all" is left to say`);
      await late.click(); await p.fill("#ho-text", "The bank called back: it did pay."); await p.locator("#own-bank-file .ho-form .btn.primary").click();
      await p.waitForSelector("#own-bank-file .ho-form .btn.sign"); await p.locator("#own-bank-file .ho-form .btn.sign").click();
      await p.waitForSelector('#own-bank-file[data-state="confirmed"]');
      ok((await p.locator("#own-bank-file [data-act=file]").count()) === 0 && (await p.locator("#own-bank-file [data-act=clear_check]").count()) === 0, `${at}: put right, the file is closed and there is nothing left to say`);
      await shot("put-right", "#own-bank-file");
    }
  }
  // A payment typed at the bank by hand, without Purser's reference: beside the bill, before it is paid again.
  const other = await bill(), o = ledger.prepare("SELECT total, reading_json AS j FROM ap_invoices WHERE id = ?").get(other) as { total: string; j: string };
  const hand = fill(DEBIT, { E2E: "NOTPROVIDED", ACCOUNT: OWN, AMOUNT: o.total, CREDITOR_IBAN: (JSON.parse(o.j) as { iban: string }).iban, MSG_ID: `HAND-${other}`, REF: `HAND-${other}`, DAY: bankDay() });
  const added = await c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/xml", origin: ORIGIN }, body: hand });
  ok(added.status === 200, `${at}: a statement with a payment made by hand is read`);
  await c.env.engine!(t.id).sync();
  await open(`invoices/${other}`, "#unmatched-lines:not(:empty)");
  ok(/A line we could not match: €\s?[\d,.]+ on /.test(await text("#unmatched-lines")) && /It may be this bill, paid outside Purser/.test(await text("#unmatched-lines")) && !/Paid on|Your bank booked it/.test(await text("#view")), `${at}: it stands beside the bill, and nothing reads paid or booked (${(await text("#unmatched-lines")).slice(0, 60)})`);
  await narrow("the bill with a line that was not matched"); await shot("unmatched", "#unmatched-lines");
  ok(errors.length === 0, `${at}: no page errors${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await ctx.close();
}
await browser.close(); c.close();
console.log(failed ? `\nown bank check: ${failed} problem(s)` : "\nown bank check: all passed");
process.exit(failed ? 1 : 0);
