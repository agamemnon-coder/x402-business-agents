// Browser check of Secure Payment Confirmation on the phone's approval page (not part of npm test; needs Playwright and
// a Chromium/Chrome that implements SPC):
//   npx tsx test/browser/spc.check.ts            (CHROMIUM_PATH=/path/to/chrome to choose the browser)
// A throwaway ledger with one invoice payment of EUR 1,850.00 to Bergtex Textil GmbH, and the company's rule that a
// payment above EUR 1,000.00 is approved only through the browser's own payment confirmation
// (approval.browser_confirmed_eur). The local relay serves the real pages; Chrome's virtual authenticator (WebAuthn
// over CDP, user verification on) is the CFO's passkey, and CDP's Page.setSPCTransactionMode("autoAccept") presses
// "Verify" in the browser's SPC dialog, which a check cannot see. The page enrols a passkey with the payment extension,
// then approves through PaymentRequest; the runner verifies that the browser showed exactly the signed payee and amount.
// Then the same page in a browser without SPC: the page says the company requires it and signs nothing.
//
// Playwright's own headless shell has no SPC at all: the check runs the full Chromium (channel "chromium"), headless.
// Headless Chrome on Linux does not offer SPC by default (PaymentRequest.securePaymentConfirmationAvailability() answers
// "unavailable-feature-not-enabled"); Chrome ships it on Windows, macOS and Android. The check switches it on with
// --enable-blink-features=SecurePaymentConfirmation --enable-features=SecurePaymentConfirmationBrowser,
// SecurePaymentConfirmationDebug (measured with Chrome for Testing 158: then "available"). The debug feature relaxes
// Chrome's own platform checks, not what the runner checks. A fake executor: nothing moves.

import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../../src/lib/terms.js";
import { activePasskey, confirmPasskey, openEnrolment, pendingPasskeys } from "../../src/passkey/ledger.js";
import { reverifyPasskeyApprovals } from "../../src/passkey/webauthn.js";
import { createProposal } from "../../src/policy/approvals.js";
import { approvalSignatureRefusal } from "../../src/policy/signedApproval.js";
import { viewerLink } from "../../src/relay/config.js";
import { startLocalRelay } from "../../src/relay/local.js";
import { RelayRunner } from "../../src/relay/runner.js";
import { displayKey } from "../../src/relay/sign.js";

const SPC_FLAGS = ["--enable-blink-features=SecurePaymentConfirmation", "--enable-features=SecurePaymentConfirmationBrowser,SecurePaymentConfirmationDebug"];
const dir = mkdtempSync(join(tmpdir(), "purser-spc-"));
const db = openDb(join(dir, "world.sqlite"));
const now = new Date();
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const set = (key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, now.toISOString());
set("approval.confirmation", "opted_out");
set("approval.browser_confirmed_eur", "1000.00");
const terms = (id: string): Terms => ({
  schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: iso(now.getTime() + 30 * 60_000), invoice_no: `BTX-${id}`, vendor: "Bergtex Textil GmbH",
  amount: "1850.00", currency: "EUR", fee_max: "0.00", beneficiary_id: "ben_1", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", bic: "COBADEFFXXX",
  method: "LOCAL", clearing: "SEPA", reference: `BTX-${id}`, reason: "goods_purchase", transfer_request_id: `req-${id}`, conversion: null,
});
createProposal(db, { terms: terms("P-0001"), createdBy: "payer" }, now);
createProposal(db, { terms: terms("P-0002"), createdBy: "payer" }, now);

const local = await startLocalRelay({ port: 0, token: "spc-check" });
const cfg = { url: local.url, origin: local.url, rpId: "localhost", token: "spc-check" };
const signer = displayKey(join(dir, "relay-display-key.pem"));
const executed: string[] = [];
const runner = new RelayRunner({ db, cfg, fetch, signer, log: () => {}, execute: async (_d, id) => { executed.push(id); } });
const { code } = openEnrolment(db, { rpId: cfg.rpId, origin: cfg.origin }, now);
let syncing = true;
const loop = (async () => { while (syncing) { await runner.syncOnce().catch((e: Error) => console.error(e.message)); await new Promise((r) => setTimeout(r, 300)); } })();

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require("playwright") as { chromium: any };
let failures = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? "ok  " : "FAIL"}  ${what}`); if (!ok) failures++; };

/** A phone with the CFO's passkey: Chrome's virtual authenticator, and SPC's dialog accepted as a person would. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function phone(args: string[]): Promise<{ browser: any; page: any; errors: string[] }> {
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chromium" }), args });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await cdp.send("Page.setSPCTransactionMode", { mode: "autoAccept" });
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  return { browser, page, errors };
}

try {
  const { browser, page, errors } = await phone(SPC_FLAGS);
  await page.goto(viewerLink(cfg, signer.publicSpki));
  // Any other page of the site keeps the Payment Request API off (payment=()): SPC is unavailable there.
  const avail = () => page.evaluate(() => (PaymentRequest as unknown as { securePaymentConfirmationAvailability?: () => Promise<string> }).securePaymentConfirmationAvailability?.());
  const elsewhere = await avail();
  check(elsewhere === "unavailable-no-permission-policy", `the dashboard keeps the Payment Request API off (${String(elsewhere)})`);
  const headers = (await page.goto(`${cfg.url}/approve/P-0001`)).headers();
  check(/payment=\(self\)/.test(headers["permissions-policy"] ?? "") && headers["content-security-policy"] !== undefined, "the approval page allows the Payment Request API for this site only; its CSP is unchanged");
  const availability = await avail();
  check(availability === "available", `on the approval page this Chrome offers SPC (${String(availability)})`);

  // Enrol: the page asks for a passkey SPC can use (the payment extension).
  await page.goto(`${cfg.url}/enrol`);
  await page.fill("#code", code.toLowerCase());
  await page.click("button.confirm");
  await page.waitForFunction(() => document.querySelector(".verdict-head")?.textContent === "Confirm on the runner", null, { timeout: 20_000 });
  const fp = pendingPasskeys(db)[0]?.fingerprint ?? "";
  confirmPasskey(db, fp);
  check(activePasskey(db) !== null, "enrolled: the passkey counts once its fingerprint is confirmed on the runner");

  // Approve through the browser's own dialog.
  // The runner pushes the enrolled passkey to the relay on its next sync; the page arms Approve only for an enrolled one.
  await new Promise((r) => setTimeout(r, 1500));
  await page.goto(`${cfg.url}/approve/P-0001`);
  await page.waitForSelector("#approve");
  await page.waitForFunction(() => !(document.querySelector("#approve") as HTMLButtonElement | null)?.disabled, null, { timeout: 20_000 })
    .catch(async (e: Error) => { console.log(`page: ${String(await page.textContent("#app")).slice(0, 600)}`); throw e; });
  await page.click("#approve");
  await page.waitForSelector(".verdict.ok, .verdict.bad", { timeout: 30_000 });
  const verdict = `${await page.textContent(".verdict-head")}: ${await page.textContent(".verdict-what")}`;
  const row = db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = 'P-0001'").get() as { assertion_json: string } | undefined;
  const client = row ? JSON.parse(Buffer.from((JSON.parse(row.assertion_json) as { response: { clientDataJSON: string } }).response.clientDataJSON, "base64url").toString("utf8")) as Record<string, unknown> : null;
  const payment = (client?.payment ?? {}) as { payeeName?: string; total?: { value?: string; currency?: string }; topOrigin?: string; instrument?: { icon?: string; displayName?: string } };
  check(client?.type === "payment.get", `the signature is the browser's payment confirmation (${String(client?.type)}); page: ${verdict}`);
  check(payment.payeeName === "Bergtex Textil GmbH" && payment.total?.value === "1850.00" && payment.total?.currency === "EUR" && payment.topOrigin === cfg.origin,
    `what the browser showed and signed: ${payment.payeeName} ${payment.total?.currency} ${payment.total?.value} on ${payment.topOrigin}`);
  check(payment.instrument?.icon === `${cfg.origin}/assets/app-icon-192.png` && payment.instrument?.displayName === "Purser P-0001", `the instrument: ${payment.instrument?.displayName}, our own icon`);
  check((db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get() as { status: string }).status !== "PENDING_APPROVAL" && approvalSignatureRefusal(db, "P-0001") === null, "the runner approved it, and the execution guard's re-check stands");
  const re = await reverifyPasskeyApprovals(db);
  check(re.length === 1 && re[0]!.ok, `npm run verify: ${re[0]?.what} ${re[0]?.detail}`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await browser.close();

  // The same page in a browser without SPC: required above the amount, so nothing is signed and the page says why.
  const plain = await phone([]);
  await plain.page.goto(viewerLink(cfg, signer.publicSpki));
  await plain.page.goto(`${cfg.url}/approve/P-0002`);
  await plain.page.waitForSelector("#approve");
  await plain.page.waitForFunction(() => !(document.querySelector("#approve") as HTMLButtonElement | null)?.disabled, null, { timeout: 20_000 });
  await plain.page.click("#approve");
  await plain.page.waitForFunction(() => /Secure Payment Confirmation/.test(document.body.textContent ?? ""), null, { timeout: 10_000 }).catch(() => {});
  const said = (await plain.page.textContent("body")) ?? "";
  check(/requires this payment to be confirmed in the browser's own payment window/.test(said), "without SPC: the page says the company requires it, and signs nothing");
  check((db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0002'").get() as { status: string }).status === "PENDING_APPROVAL", "without SPC: P-0002 still waits");
  await plain.browser.close();
} finally {
  syncing = false;
  await loop;
  local.server.close();
}
check(executed.join() === "P-0001", `the (fake) executor ran once, for P-0001 (${executed.join()})`);
console.log(failures === 0 ? "\nSPC browser check passes" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
