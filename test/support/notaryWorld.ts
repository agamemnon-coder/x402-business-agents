// A Purser ledger with a real invoice payment (EUR 240.00) the CFO approved with a (software) passkey, and three approval
// notaries run in-process on temporary data folders: N1 (the Windows VPS), N2 (the Linux node), both online, and N3, the
// offline recovery notary (no URL until a recovery ceremony gives it one). They are reached through a fake transport
// that calls each notary's own HTTP handler by host: no socket, no network. The CFO's enrolment and the notary policy go
// the real way: filed as a notary_enrolment proposal, signed with the CFO's passkey, exported as a bundle, accepted on
// each notary's console, and adopted in Purser with the three notaries' signed receipts.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseInvoiceFallback } from "../../src/agents/invoice.js";
import { proposeInvoicePayment, seedTreasury } from "../../src/agents/euroBill.js";
import { openDb, type DB } from "../../src/db/open.js";
import type { NotaryTransport } from "../../src/notary/client.js";
import { defaultQuorum, notaryEnrolmentBundle, proposeNotaryEnrolment, type NotaryPolicy, type Quorum } from "../../src/notary/enrolment.js";
import { adoptNotaryPolicy } from "../../src/notary/guard.js";
import { useNotaryGenesis } from "../../src/notary/policyChain.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../../src/passkey/ledger.js";
import { processAssertion, processRegistration } from "../../src/passkey/process.js";
import { challengeFor } from "../../src/passkey/webauthn.js";
import { LICENCE_COMMAND, withOrigin } from "../../src/provenance/origin.js";
import { FakeAirwallex } from "../../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { fixtureText } from "../../src/tokenize/standIn.js";
import type { PolicyReceipt } from "../../src/notary/cosignature.js";
import { handler, type Answer } from "../../notary/src/http.js";
import { loadOrCreateKeys, publicKeys, type NotaryKeys } from "../../notary/src/keys.js";
import { enrolOnConsole, type NotaryDeps } from "../../notary/src/notarize.js";
import { NotaryStore } from "../../notary/src/store.js";

export const RP = "notary-world.invalid";
export const ORIGIN = `https://${RP}`;
export const COMPANY = "northwind-outdoor";
export const URLS = { N1: "https://n1.notary.test", N2: "https://n2.notary.test", N3: "https://n3.notary.test" } as const;
export type NotaryName = keyof typeof URLS;

/** An in-process notary on its own data folder. */
export function inProcessNotary(o: { dir?: string; now?: () => Date } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "purser-notary-"));
  const { keys } = loadOrCreateKeys(dir);
  const store = new NotaryStore(dir);
  const deps: NotaryDeps = { keys, store, now: o.now ?? (() => new Date()), enrolDelayMs: 24 * 3_600_000 };
  const logs: Record<string, unknown>[] = [];
  const handle = handler(deps, { log: (l) => logs.push(l) });
  const calls: { path: string; body: string }[] = [];
  /** The fake transport to this notary alone: its own HTTP handler, in-process. */
  const transport: NotaryTransport = async (url, body) => {
    const path = new URL(url).pathname;
    calls.push({ path, body });
    const a: Answer = handle("POST", path, body, "purser-test");
    return { status: a.status, text: JSON.stringify(a.body) };
  };
  return { dir, keys, store, deps, logs, handle, transport, calls };
}
export type InProcessNotary = ReturnType<typeof inProcessNotary>;

/** The notary's public keys as the owner pins them. */
export const pinOf = (k: NotaryKeys) => { const p = publicKeys(k); return { key_id: p.key_id, ed25519: p.ed25519, ml_dsa_65: p.ml_dsa_65 }; };

/** Routes each request to the notary whose URL it names; a notary in `down` cannot be reached. */
export function routed(notaries: Record<NotaryName, InProcessNotary>, down: Set<NotaryName> = new Set()): NotaryTransport {
  return async (url, body) => {
    const name = (Object.keys(URLS) as NotaryName[]).find((n) => url.startsWith(URLS[n]));
    if (!name) throw new Error(`no notary at ${url}`);
    if (down.has(name)) throw new Error(`connect ECONNREFUSED (${name} is down)`);
    return notaries[name].transport(url, body);
  };
}

/** Enrols a software passkey in `db` for `label` through the real ceremony (the CFO, or anyone who can open enrolment). */
export async function enrolPasskey(db: DB, label: string, now: Date, o: { replace?: boolean } = {}): Promise<FakeAuthenticator> {
  const auth = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...(o.replace ? { replace: true } : {}) }, now);
  const credential = auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP });
  const reg = await processRegistration(db, { ticket: `enrol-${label}-${auth.credentialId}`, kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential }), received_at: now.toISOString() }, { label }, now);
  if (reg.status !== "pending") throw new Error(`not enrolled: ${JSON.stringify(reg)}`);
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), now);
  return auth;
}

let counter = 0;
/** `auth` signs the exact terms of `proposalId` and Purser records the approval, as the phone's Face ID does. */
export async function approveWith(db: DB, auth: FakeAuthenticator, proposalId: string, at = new Date()): Promise<void> {
  const hash = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
  const assertion = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter + 1 });
  const r = await processAssertion(db, { ticket: `approve-${proposalId}-${counter}`, kind: "assertion", proposal_id: proposalId, body: JSON.stringify({ proposal_id: proposalId, terms_sha256: hash, credential: assertion }), received_at: at.toISOString() }, at);
  if (r.status !== "approved") throw new Error(`${proposalId} was not approved: ${JSON.stringify(r)}`);
}

export interface InvoiceTerms { amount: string; currency: string; beneficiary_id: string; transfer_request_id: string; expires_at: string }
export const termsOf = (db: DB, id: string) => JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as InvoiceTerms & Record<string, unknown>;

/**
 * The whole world. `tiers`: the CFO's solo limit and the higher threshold (default EUR 100.00 and 1000.00: the EUR
 * 240.00 invoice is in tier B; pass ["50.00", "200.00"] for tier C). `adopt: false` leaves the company without a notary
 * policy (the default for a company: off).
 */
export async function notaryWorld(o: { tiers?: [string, string]; policy?: Partial<NotaryPolicy>; quorum?: (q: Quorum) => Quorum; approve?: boolean; adopt?: boolean; at?: Date } = {}) {
  const db = openDb(":memory:");
  const rail = new FakeAirwallex();
  await seedTreasury(db, rail, rail);
  // `at`: when the CFO's passkey and the notary policy were set up (the notaries' clocks too); then real time again.
  const clock = { at: o.at ?? null as Date | null };
  const now = o.at ?? new Date();
  const cfo = await enrolPasskey(db, "cfo", now);
  const document = fixtureText();
  const out = await withOrigin(LICENCE_COMMAND, () => proposeInvoicePayment(db, rail, parseInvoiceFallback(document), document));
  if (out.kind !== "proposed") throw new Error(`not proposed: ${out.reason}`);
  const proposalId = out.proposal.proposal_id;
  const terms = termsOf(db, proposalId);
  const tick = () => clock.at ?? new Date();
  const notaries = { N1: inProcessNotary({ now: tick }), N2: inProcessNotary({ now: tick }), N3: inProcessNotary({ now: tick }) };
  const [solo, higher] = o.tiers ?? ["100.00", "1000.00"];
  const base = defaultQuorum({ N1: pinOf(notaries.N1.keys), N2: pinOf(notaries.N2.keys), N3: pinOf(notaries.N3.keys) }, solo, higher);
  const enrol = proposeNotaryEnrolment(db, { company: COMPANY, version: "1", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [terms.beneficiary_id], max_window_hours: "24", ...o.policy }, quorum: o.quorum ? o.quorum(base) : base }, now);
  await approveWith(db, cfo, enrol.proposal_id, o.at ?? new Date());
  const bundle = notaryEnrolmentBundle(db, enrol.proposal_id);
  // The owner, on each notary's console (N3 during the genesis ceremony, before it goes back offline).
  const receipts: PolicyReceipt[] = [];
  for (const n of [notaries.N1, notaries.N2, notaries.N3]) {
    const r = enrolOnConsole(n.deps, bundle, { replace: false });
    if (!r.ok) throw new Error(`a notary did not enrol the company: ${r.reason}`);
    receipts.push(r.receipt);
  }
  if (o.adopt !== false) {
    // The genesis pin, outside the ledger (the runner's PURSER_NOTARY_GENESIS; here set for this ledger alone).
    useNotaryGenesis(db, [bundle.terms_sha256]);
    adoptNotaryPolicy(db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli", o.at ?? new Date());
  }
  if (o.approve !== false && !o.at) await approveWith(db, cfo, proposalId);
  return { db, rail, cfo, proposalId, terms, notaries, enrolProposalId: enrol.proposal_id, bundle, receipts, clock, base: o.quorum ? o.quorum(base) : base };
}
