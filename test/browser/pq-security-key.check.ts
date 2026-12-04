// The hardware security key leg kind (src/passkey/pqSecurityKeyLeg.ts) with Chrome's own virtual authenticator playing
// a USB security key (4 Dec): CDP WebAuthn.addVirtualAuthenticator, ctap2, transport "usb". Asked for attestation
// "direct", it makes ML-DSA credentials with packed attestation, signed ES256 by Chromium's built-in batch certificate
// (AAGUID 01020304-0506-0708-0102-030405060708). Purser's own server code checks everything Chrome made, on a runner
// ledger that requires attestation: bound when a (test) FIDO Metadata Service BLOB lists that certificate for that
// AAGUID; refused when it lists another root, when it reports the model REVOKED, and when the key gives no attestation.
// Then the attested leg approves beside the hardware passkey. Test money only; localhost only.
// npx tsx test/browser/pq-security-key.check.ts [--chrome /usr/bin/google-chrome]
import { createServer } from "node:http";
import { chromium, type Page } from "playwright";
import { openDb } from "../../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../../src/passkey/ledger.js";
import { verifyMdsBlob } from "../../src/passkey/mds.js";
import { processRegistration } from "../../src/passkey/process.js";
import { activeLegOf, checkPqLeg, finishPqLeg, pqBindHash, startPqLeg } from "../../src/passkey/pqLeg.js";
import { attestationOf, requireLegAttestation } from "../../src/passkey/pqSecurityKeyLeg.js";
import { challengeFor } from "../../src/passkey/webauthn.js";
import { spkiSha256OfCose } from "../../src/passkey/ledger.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { sha256Hex } from "../../src/lib/terms.js";
import { decodeAttestationObject, isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { mdsBlob, mdsEntryFor, mdsSigner } from "../support/mds.js";
import { attestationChain } from "../support/x509.js";

let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const at = process.argv.indexOf("--chrome");
const executablePath = at > 0 ? process.argv[at + 1] : undefined;

const port = 9600 + Math.floor(Math.random() * 300);
const origin = `http://localhost:${port}`;
const C = { origin, rpId: "localhost" };
const server = createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end("<!doctype html><title>security key</title>"); }).listen(port);
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox"] });
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(`${origin}/`);
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "usb", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
console.log(`info  ${browser.version()}`);

// The ceremonies, as the page runs them (plain JavaScript, so the bundler adds nothing to what runs in the page).
const PAGE_JS = `
window.pqsk = (() => {
  const b = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const u = (a) => { let s = ""; for (const x of new Uint8Array(a)) s += String.fromCharCode(x); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  return {
    async register(o) {
      const c = await navigator.credentials.create({ publicKey: { rp: { name: "Purser", id: "localhost" }, user: { id: b(o.userId), name: "cfo", displayName: "CFO" }, challenge: b(o.challenge), pubKeyCredParams: [{ type: "public-key", alg: o.alg }], attestation: o.attestation, authenticatorSelection: { authenticatorAttachment: "cross-platform", userVerification: "required" } } });
      const r = c.response;
      return { id: c.id, rawId: u(c.rawId), type: "public-key", authenticatorAttachment: c.authenticatorAttachment, clientExtensionResults: {}, response: { clientDataJSON: u(r.clientDataJSON), attestationObject: u(r.attestationObject), transports: r.getTransports() } };
    },
    async sign(o) {
      const c = await navigator.credentials.get({ publicKey: { challenge: b(o.challenge), rpId: "localhost", allowCredentials: [{ type: "public-key", id: b(o.id) }], userVerification: "required" } });
      const r = c.response;
      return { id: c.id, rawId: u(c.rawId), type: "public-key", authenticatorAttachment: "cross-platform", clientExtensionResults: {}, response: { clientDataJSON: u(r.clientDataJSON), authenticatorData: u(r.authenticatorData), signature: u(r.signature) } };
    },
  };
})();`;
await page.evaluate(PAGE_JS);
type Reg = { id: string; rawId: string; type: "public-key"; authenticatorAttachment: "cross-platform" | "platform"; clientExtensionResults: Record<string, never>; response: { clientDataJSON: string; attestationObject: string; transports: string[] } };
type Sig = { id: string; rawId: string; type: "public-key"; authenticatorAttachment: "cross-platform"; clientExtensionResults: Record<string, never>; response: { clientDataJSON: string; authenticatorData: string; signature: string } };
/** navigator.credentials.create in the page, as RegistrationResponseJSON. */
const register = (p: Page, o: { challenge: string; userId: string; alg: number; attestation: "direct" | "none" }): Promise<Reg> => p.evaluate((x) => (window as unknown as { pqsk: { register(o: unknown): Promise<Reg> } }).pqsk.register(x), o);
/** navigator.credentials.get in the page, as AuthenticationResponseJSON. */
const sign = (p: Page, o: { challenge: string; id: string }): Promise<Sig> => p.evaluate((x) => (window as unknown as { pqsk: { sign(o: unknown): Promise<Sig> } }).pqsk.sign(x), o);

// A runner ledger: the CFO's hardware passkey (ES256, a software key here), and the policy: attested legs only.
const t0 = new Date();
const db = openDb(":memory:");
const hw = new FakeAuthenticator();
const { window, code } = openEnrolment(db, C, t0);
await processRegistration(db, { ticket: "sk-1", kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential: hw.register({ challenge: window.challenge, ...C }) }), received_at: t0.toISOString() }, { label: "max" }, t0);
confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
requireLegAttestation(db, "max", t0);
let counter = 0;

// One ML-DSA-65 credential made with attestation "direct": read its AAGUID and batch certificate from what Chrome sent.
const s = mdsSigner();
async function attempt(alg: number, mdsFor: (aaguid: string, cert: Buffer) => ReturnType<typeof verifyMdsBlob>, attestation: "direct" | "none" = "direct") {
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, new Date());
  const reg = await register(page, { challenge: w.challenge, userId: w.user_id, alg, attestation });
  const att = decodeAttestationObject(isoBase64URL.toBuffer(reg.response.attestationObject));
  const ad = parseAuthenticatorData(att.get("authData"));
  const x5c = ((att.get("attStmt") as Map<string, unknown>).get("x5c") as Uint8Array[] | undefined) ?? [];
  const aaguid = Buffer.from(ad.aaguid!).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  const cose = Buffer.from(ad.credentialPublicKey!).toString("base64url");
  const bind = challengeFor(pqBindHash(hw.credentialId, reg.id, spkiSha256OfCose(cose)));
  const r = await finishPqLeg(db, {
    partner: hw.credentialId, credential: reg,
    partner_binding: hw.sign({ challenge: bind, ...C, counter: ++counter }), pq_binding: await sign(page, { challenge: bind, id: reg.id }),
    attestation: { mds: mdsFor(aaguid, Buffer.from(x5c[0] ?? new Uint8Array())) },
  }, new Date());
  return { r, reg, fmt: att.get("fmt"), aaguid, certs: x5c.length };
}
const blob = (entries: unknown[]) => verifyMdsBlob(mdsBlob(s, { no: 1, nextUpdate: "2099-01-01", entries }), { roots: [s.root.pem], now: new Date() });
const asRoot = (der: Buffer) => ({ der, pem: "", key: null as never, name: { CN: "" } });

const other = attestationChain("01020304-0506-0708-0102-030405060708", { org: "Not Chromium" });
const notListed = await attempt(-49, (aaguid) => blob([mdsEntryFor(aaguid, [other.root])]));
ok(notListed.fmt === "packed" && notListed.certs === 1, `Chrome's virtual USB key makes ML-DSA-65 with packed attestation (${notListed.fmt}, ${notListed.certs} certificate, AAGUID ${notListed.aaguid})`);
ok(!notListed.r.ok && /not one the FIDO Metadata Service lists/.test((notListed.r as { reason: string }).reason), `an attestation chain not in MDS for the model is refused: ${(notListed.r as { reason?: string }).reason ?? "bound"}`);
const revoked = await attempt(-49, (aaguid, cert) => blob([mdsEntryFor(aaguid, [asRoot(cert)], [{ status: "REVOKED", effectiveDate: "2026-12-01" }])]));
ok(!revoked.r.ok && /REVOKED/.test((revoked.r as { reason: string }).reason), `a model MDS reports REVOKED is refused: ${(revoked.r as { reason?: string }).reason ?? "bound"}`);
const none = await attempt(-49, (aaguid, cert) => blob([mdsEntryFor(aaguid, [asRoot(cert)])]), "none");
ok(!none.r.ok, `attestation "none" where the company requires one is refused: ${(none.r as { reason?: string }).reason ?? "bound"}`);
const bound = await attempt(-49, (aaguid, cert) => blob([mdsEntryFor(aaguid, [asRoot(cert)], undefined, "Chromium virtual security key (test MDS entry)")]));
ok(bound.r.ok, `bound when the MDS lists Chromium's batch certificate for its AAGUID: ${bound.r.ok ? bound.r.label : (bound.r as { reason: string }).reason}`);
ok(activeLegOf(db, hw.credentialId)?.credential_id === bound.reg.id && attestationOf(db, bound.reg.id)?.kind === "security-key", "the leg is active, its attestation on record");

// The attested leg approves beside the hardware passkey: Chrome's ML-DSA-65 signature over the approval challenge.
const hash = sha256Hex(`terms ${Date.now()}`);
const pq = await sign(page, { challenge: challengeFor(hash), id: bound.reg.id });
ok((await checkPqLeg(db, { keyId: hw.credentialId, termsSha256: hash, pq })).ok, "Chrome's ML-DSA-65 signature over the terms verifies as the leg's, with Purser's own verifier");

await browser.close();
server.close();
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
